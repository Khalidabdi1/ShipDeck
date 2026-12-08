import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import type { ShipdeckConfig } from "../config"
import type { Actor, Build, BuildStep, LogLine, Runner } from "../model"
import { notify, notifyTargets } from "../notify"
import { runGit } from "../releasenotes"
import type { Store } from "../store"
import { hasFingerprintTool, projectFingerprint, saveBaseline } from "../updates/fingerprint"
import { type BuildPlanOptions, buildDirectory, type PlannedStep, planBuild } from "./plan"
import { matchRule, type TriageContext, triage } from "./triage"

interface BuildSubprocess {
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  exited: Promise<number>
  kill(signal: "SIGTERM" | "SIGKILL"): void
}

type BuildSpawn = (
  argv: string[],
  options: {
    cwd: string
    env?: PlannedStep["env"]
    stdin: "ignore"
    stdout: "pipe"
    stderr: "pipe"
    timeout: number
    killSignal: "SIGKILL"
  },
) => BuildSubprocess

interface StartBuildOptions extends Omit<BuildPlanOptions, "buildId"> {
  store: Store
  runner: Runner
  by: Actor
  now?: () => number
  spawn?: BuildSpawn
  onLog?: (build: Build, line: LogLine) => void
  /** Vault secrets for this profile (see buildSecrets): added to the build's env, scrubbed from its log. */
  secrets?: Record<string, string>
  notify?: ShipdeckConfig["notify"]
}

export interface RunningBuild {
  build: Build
  done: Promise<Build>
  cancel(): void
}

// Expo install and prebuild share the project tree. Native builds of the same platform also
// share their inputs and Gradle's output directory, so serialize each group within this process.
const pending = new Map<string, Promise<void>>()

async function serial<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = pending.get(key)
  const next = (previous ?? Promise.resolve()).then(work)
  const settled = next.then(
    () => {},
    () => {},
  )
  pending.set(key, settled)
  try {
    return await next
  } finally {
    if (pending.get(key) === settled) pending.delete(key)
  }
}

async function readLines(reader: ReadableStreamDefaultReader<Uint8Array>, emit: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder()
  let pendingLine = ""
  const consume = (text: string) => {
    const lines = (pendingLine + text).split("\n")
    pendingLine = lines.pop() ?? ""
    for (const line of lines) emit(line.replace(/\r$/, ""))
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      consume(decoder.decode(value, { stream: true }))
    }
    consume(decoder.decode())
    if (pendingLine) emit(pendingLine.replace(/\r$/, ""))
  } finally {
    reader.releaseLock()
  }
}

function workspaceArguments(step: PlannedStep, scheme: string | undefined): string[] {
  const workspace = step.argv[2]
  if (workspace && existsSync(workspace)) return step.argv
  const workspaces = readdirSync(step.cwd).filter((entry) => entry.endsWith(".xcworkspace"))
  const matching = workspaces.find((entry) => entry === `${scheme}.xcworkspace`)
  const selected = matching ?? (workspaces.length === 1 ? workspaces[0] : undefined)
  if (!selected) {
    throw new Error(
      workspaces.length
        ? "Multiple Xcode workspaces found. Set the iOS scheme to select one."
        : "No Xcode workspace found in ios/",
    )
  }
  const fallbackScheme = basename(selected, ".xcworkspace")
  return [
    "xcodebuild",
    "-workspace",
    join(step.cwd, selected),
    "-scheme",
    scheme ?? fallbackScheme,
    ...step.argv.slice(5),
  ]
}

function findArtifact(pattern: string, directory: boolean): string {
  const dir = dirname(pattern)
  const matches = [...new Bun.Glob(basename(pattern)).scanSync({ cwd: dir, absolute: true, onlyFiles: !directory })]
    .map((path) => ({ path, stat: statSync(path) }))
    .filter(({ stat }) => (directory ? stat.isDirectory() : stat.isFile()))
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || a.path.localeCompare(b.path))
  const path = matches[0]?.path
  if (!path) throw new Error(`No build artifact found at ${pattern}`)
  return path
}

/** Gradle has no standard versionCode override. Patch the native prebuild output for this
 * invocation and restore it afterward. Expo's app.json is never edited. */
function patchVersionCode(root: string, number: number, skip: (line: string) => void): () => void {
  const path = join(root, "android", "app", "build.gradle")
  const original = existsSync(path) ? readFileSync(path, "utf8") : ""
  const pattern = /^(\s*versionCode[ \t]+)\d+\b/m
  if (!pattern.test(original)) {
    skip("Skipping Android auto-increment because android/app/build.gradle has no numeric versionCode")
    return () => {}
  }
  const updated = original.replace(pattern, (_match, prefix: string) => `${prefix}${number}`)
  if (updated === original) return () => {}
  writeFileSync(path, updated)
  return () => {
    // Don't overwrite a concurrent edit from outside ShipDeck.
    if (existsSync(path) && readFileSync(path, "utf8") === updated) writeFileSync(path, original)
  }
}

function exportOptions(method: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>method</key><string>${Bun.escapeHTML(method)}</string>
  <key>signingStyle</key><string>automatic</string>
</dict></plist>
`
}

/** Start a local build and return its handle before spawning the native tools. */
export function startBuild({
  store,
  runner,
  by,
  now = Date.now,
  spawn = (argv, options) => Bun.spawn(argv, options),
  onLog,
  secrets = {},
  notify: notifications,
  ...options
}: StartBuildOptions): RunningBuild {
  if (runner.kind !== "local") throw new Error("Starting builds on SSH runners isn't available yet")
  const { project, profile, profileName, os } = options
  const root = resolve(options.root)
  const queued = planBuild({ root, project, profile, profileName, os })
  const initial = store.insertBuild({
    os,
    profile: profileName,
    runner: runner.id,
    by,
    version: project.version,
    projectRoot: realpathSync(root),
    buildNumber: project.buildNumber + Number(profile.autoIncrement ?? false),
    commit: "",
    branch: "",
    createdAt: now(),
    state: "running",
    progress: 0,
    steps: queued.map(({ name }) => ({ name, state: "queued" })),
  })
  const dir = buildDirectory(root, os, initial.id)
  const templateDir = buildDirectory(root, os, "{id}")
  const steps = queued.map((step) => ({
    ...step,
    argv: step.argv.map((arg) => (arg.startsWith(templateDir) ? dir + arg.slice(templateDir.length) : arg)),
    env: { ...step.env, ...secrets },
    artifactGlob: step.artifactGlob?.replace(templateDir, dir),
  }))
  const secretValues = new Set(
    [
      // Only secrets: public profile values ("production", "1") would scrub ordinary log text.
      ...Object.values(secrets),
      ...Object.entries(process.env)
        .filter(([key]) =>
          /TOKEN|SECRET|PASSWORD|PASSWD|KEYSTORE|(?:PRIVATE|API|VAULT|SIGNING|ACCESS)_KEY|CREDENTIAL/i.test(key),
        )
        .map(([, value]) => value),
    ]
      .flatMap((value) => value?.split(/\r?\n/) ?? [])
      .filter((value) => value.length >= 4)
      .sort((a, b) => b.length - a.length),
  )
  const log = (stream: LogLine["stream"], text: string) => {
    for (const value of secretValues) text = text.replaceAll(value, "[redacted]")
    const line = store.appendLog(initial.id, stream, text)
    onLog?.(initial, line)
    return line
  }

  let build = initial
  let index = 0
  let child: BuildSubprocess | undefined
  let killTimer: ReturnType<typeof setTimeout> | undefined
  let progressTimer: ReturnType<typeof setTimeout> | undefined
  let stepStartedAt = now()
  const update = (patch: Partial<Build>) => {
    build = store.updateBuild(initial.id, patch) ?? { ...build, ...patch }
  }
  const updateStep = (state: BuildStep["state"], note?: string) => {
    update({
      steps: build.steps.map((step, at) =>
        at === index
          ? { ...step, state, note, durationMs: state === "running" ? undefined : now() - stepStartedAt }
          : step,
      ),
    })
  }

  async function command(step: PlannedStep, argv = step.argv): Promise<void> {
    log("step", argv.join(" "))
    if (build.state !== "running") return
    const running = spawn(argv, {
      cwd: step.cwd,
      env: step.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: step.timeoutMs,
      killSignal: "SIGKILL",
    })
    child = running
    const stdout = running.stdout.getReader()
    const stderr = running.stderr.getReader()
    const results = await Promise.allSettled([
      readLines(stdout, (line) => log("out", line)),
      readLines(stderr, (line) => log("err", line)),
      running.exited.then(async (code) => {
        clearTimeout(killTimer)
        child = undefined
        // A killed child can leave descendants holding the pipe file descriptors.
        if (build.state === "canceled" || code === 137 || code === 143) {
          await Promise.allSettled([stdout.cancel(), stderr.cancel()])
        }
        return code
      }),
    ])
    for (const result of results) if (result.status === "rejected") throw result.reason
    const exit = results[2]
    if (exit.status === "fulfilled" && exit.value !== 0) {
      throw new Error(
        exit.value === 137 ? "Command was killed or timed out" : `Command exited with status ${exit.value}`,
      )
    }
  }

  let artifact: string | undefined
  async function runStep(step: PlannedStep): Promise<string | undefined> {
    const skip = (reason: string) => {
      log("out", reason)
      return reason
    }
    switch (step.name) {
      case "Install dependencies":
        if (existsSync(expoPath)) return skip("Expo dependencies are already installed")
        break
      case "Prebuild":
        if (existsSync(join(root, os))) return skip(`${os}/ is already present`)
        break
      case "Pods":
        if (!existsSync(join(step.cwd, "Podfile"))) return skip("No Podfile found")
        break
      case "Export":
        writeFileSync(
          join(dir, "ExportOptions.plist"),
          exportOptions(
            profile.ios?.exportMethod ?? (profile.distribution === "store" ? "app-store-connect" : "release-testing"),
          ),
        )
        break
    }
    const restore =
      step.name === "Gradle" && profile.autoIncrement ? patchVersionCode(root, initial.buildNumber, skip) : undefined
    try {
      const simulator = step.name === "Build"
      const argv = simulator || step.name === "Archive" ? workspaceArguments(step, profile.ios?.scheme) : step.argv
      await command(step, argv)
      if (build.state === "canceled" || !step.artifactGlob) return
      const output = findArtifact(step.artifactGlob, simulator)
      if (simulator) {
        const zip = join(dir, `${basename(output)}.zip`)
        await command(step, ["ditto", "-c", "-k", "--keepParent", output, zip])
        if (build.state === "running" && !existsSync(zip)) throw new Error(`No simulator ZIP found at ${zip}`)
        artifact = zip
      } else if (os === "android") {
        // Preserve each recorded artifact when subsequent Gradle runs reuse the output directory.
        artifact = join(dir, basename(output))
        copyFileSync(output, artifact)
      } else {
        artifact = output
      }
    } finally {
      restore?.()
    }
  }

  const expoPath = join(root, "node_modules", ".bin", process.platform === "win32" ? "expo.cmd" : "expo")
  const done = serial(join(root, os), async () => {
    let completed = 0
    try {
      if (build.state === "canceled") return build
      const [commit, branch] = await Promise.all([
        runGit(["rev-parse", "--short", "HEAD"], root).catch(() => ""),
        runGit(["symbolic-ref", "--quiet", "--short", "HEAD"], root).catch(() => ""),
      ])
      if (build.state !== "running") return build
      update({ commit: commit.trim(), branch: branch.trim() })
      mkdirSync(dir, { recursive: true })
      for (const [at, step] of steps.entries()) {
        const execute = async () => {
          if (build.state !== "running") return
          index = at
          stepStartedAt = now()
          updateStep("running")
          const note = await runStep(step)
          if (build.state !== "running") return
          completed++
          updateStep("ok", note)
          progressTimer ??= setTimeout(() => {
            progressTimer = undefined
            update({ progress: Math.round((completed / steps.length) * 100) })
          }, 250)
        }
        if (step.name === "Install dependencies" || step.name === "Prebuild") {
          await serial(root, execute)
        } else {
          await execute()
        }
        if (build.state !== "running") return build
      }
      if (hasFingerprintTool(root)) {
        try {
          const { hash, sources } = await projectFingerprint(root, undefined, {
            env: { ...process.env, ...profile.env, CI: "1", ...secrets },
            platform: os,
          })
          if (build.state === "running")
            await saveBaseline(root, build.id, {
              buildNumber: build.buildNumber,
              fingerprint: hash,
              sources,
              platform: os,
            })
        } catch {
          if (build.state === "running") log("err", "Could not save the Expo fingerprint baseline for OTA updates.")
        }
      }
      if (build.state === "running") update({ state: "ok", progress: 100, finishedAt: now(), artifact })
    } catch (error) {
      if (build.state !== "running") return build
      const name = build.steps[index]?.name ?? "Build"
      const message = error instanceof Error ? error.message : "Unexpected build error"
      const line = log("err", `error: ${name}: ${message}`)
      const recent = store.tailLog(initial.id, 400)
      updateStep("failed")
      update({
        state: "failed",
        finishedAt: now(),
        progress: Math.round((completed / steps.length) * 100),
        // Known rules over the whole log, then the generic fallback over its tail.
        triage: knownCause(store.readLog(initial.id), { os, runner: runner.id, toolchain: runner }) ??
          triage(
            recent.map((entry) => entry.text),
            { os, runner: runner.id, toolchain: runner },
            recent[0]?.n,
          ) ?? {
            summary: "build failed",
            title: `${name} failed`,
            cause: line.text,
            fix: "Review the build log and retry.",
            logLine: line.n,
            logTotal: line.n,
          },
      })
    } finally {
      clearTimeout(progressTimer)
    }
    return build
  })

  return {
    build: initial,
    done: done.then(async (finished) => {
      await notify(finished.state === "ok" ? "build.ok" : "build.failed", finished, notifyTargets(notifications)).catch(
        () => {},
      )
      return finished
    }),
    cancel() {
      if (build.state !== "running") return
      clearTimeout(progressTimer)
      update({
        state: "canceled",
        finishedAt: now(),
        steps: build.steps.map((step) =>
          step.state === "running" ? { ...step, state: "canceled", durationMs: now() - stepStartedAt } : step,
        ),
      })
      if (!child) return
      const running = child
      running.kill("SIGTERM")
      killTimer = setTimeout(() => running.kill("SIGKILL"), 5_000)
    },
  }
}

/** Start both platforms with independent build records, logs and cancellation. */
export function startBuildAll(options: Omit<StartBuildOptions, "os">): [RunningBuild, RunningBuild] {
  return [startBuild({ ...options, os: "ios" }), startBuild({ ...options, os: "android" })]
}

/** A known rule anywhere in the log, with line numbers that match the stored log. */
function knownCause(log: LogLine[], ctx: TriageContext) {
  const t = matchRule(
    log.map((entry) => entry.text),
    ctx,
    log[0]?.n ?? 1,
  )
  return t && { ...t, logTotal: log.at(-1)?.n ?? t.logTotal }
}
