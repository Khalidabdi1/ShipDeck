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
import { signingMetadata } from "../credentials/accounts"
import { androidKeystoreName, androidSigningScope, gradleSigningArgs } from "../credentials/android"
import type { SigningSpawn } from "../credentials/command"
import { hasIosSigning, installSigning } from "../credentials/ios"
import { duration } from "../duration"
import { gradleFile, xcodeContainers } from "../frameworks/detect"
import { missingToolMessage, preflightToolchain, toolchainFor } from "../frameworks/toolchain"
import { xcodeRequirement } from "../frameworks/xcode"
import {
  type Actor,
  type Build,
  type BuildStep,
  frameworkPlatforms,
  frameworkSupportsUpdates,
  type LogLine,
  type Runner,
} from "../model"
import { notify, notifyTargets } from "../notify"
import { cacheDir, vaultDir } from "../paths"
import { runGit } from "../releasenotes"
import { createSshBuildSpawn, planSshBuild } from "../runners/ssh"
import type { Store } from "../store"
import { hasFingerprintTool, projectFingerprint, saveBaseline } from "../updates/fingerprint"
import { openVault, type Vault } from "../vault"
import { androidSdk, javaVersion } from "./android"
import { derivedDataPath, gradleCacheReport, podsCache } from "./cache"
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
  vault?: Vault
  signingSpawn?: SigningSpawn
  signingHome?: string
  which?: typeof Bun.which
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

function findArtifact(pattern: string, directory?: boolean): string {
  const dir = dirname(pattern)
  const matches = [
    ...new Bun.Glob(basename(pattern)).scanSync({ cwd: dir, absolute: true, onlyFiles: directory === false }),
  ]
    .map((path) => ({ path, stat: statSync(path) }))
    .filter(({ stat, path }) =>
      stat.isDirectory() ? directory !== false && path.endsWith(".app") : directory !== true,
    )
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs || a.path.localeCompare(b.path))
  const path = matches[0]?.path
  if (!path) throw new Error(`No build artifact found at ${pattern}`)
  return path
}

/** Gradle has no standard versionCode override. Patch the native prebuild output for this
 * invocation and restore it afterward. Expo's app.json is never edited. */
function patchVersionCode(native: string, number: number, skip: (line: string) => void, kotlin: boolean): () => void {
  const path = (kotlin && gradleFile(join(native, "app"), "build.gradle")) || join(native, "app", "build.gradle")
  const original = existsSync(path) ? readFileSync(path, "utf8") : ""
  const pattern = kotlin ? /^(\s*versionCode(?:[ \t]*[=(][ \t]*|[ \t]+))\d+\b/m : /^(\s*versionCode[ \t]+)\d+\b/m
  if (!pattern.test(original)) {
    skip(
      `Skipping Android auto-increment because ${kotlin ? "app/build.gradle(.kts)" : "android/app/build.gradle"} has no numeric versionCode`,
    )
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

type IosSigning = Awaited<ReturnType<typeof installSigning>>

function exportOptions(method: string, bundleId: string, signing: IosSigning): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>method</key><string>${Bun.escapeHTML(method)}</string>
  <key>signingStyle</key><string>manual</string>
  <key>teamID</key><string>${Bun.escapeHTML(signing.teamId)}</string>
  <key>signingCertificate</key><string>${Bun.escapeHTML(signing.codeSignIdentity)}</string>
  <key>provisioningProfiles</key><dict>
    <key>${Bun.escapeHTML(bundleId)}</key><string>${Bun.escapeHTML(signing.profileUuid)}</string>
  </dict>
</dict></plist>
`
}

class SigningMissing extends Error {}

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
  vault,
  signingSpawn,
  signingHome,
  which,
  ...options
}: StartBuildOptions): RunningBuild {
  const ssh = runner.kind === "ssh" ? runner.ssh : undefined
  if (runner.kind === "ssh" && !ssh) throw new Error(`Runner ${runner.id} has no SSH settings in shipdeck.json`)
  // Vault secrets never leave this machine; an SSH runner keeps its own env and signing setup.
  if (ssh && Object.keys(secrets).length) throw new Error("Configure this profile's secrets on the SSH runner itself")
  const { project, profile, profileName, os } = options
  const framework = project.framework ?? "expo"
  const root = realpathSync(resolve(options.root))
  const cache = options.cache?.enabled === false ? undefined : { hits: 0, total: 0, savedMs: 0 }
  const cacheRoot = cache && !ssh ? cacheDir() : undefined
  const bundleId = project.iosBundleId ?? (project.androidPackage ? "" : project.bundleId)
  const exportMethod = profile.ios?.exportMethod ?? (profile.distribution === "store" ? "app-store-connect" : "ad-hoc")
  const simulatorBuild = profile.ios?.simulator || profile.distribution === "simulator"
  const requiresIosSigning = os === "ios" && !simulatorBuild && (framework === "expo" || framework === "swift")
  const requiresAndroidSigning =
    os === "android" && profile.distribution !== "simulator" && (framework === "expo" || framework === "kotlin")
  const iosKind = exportMethod === "development" ? "development" : exportMethod === "ad-hoc" ? "internal" : "store"
  const signingFix =
    os === "ios"
      ? `shipdeck credentials ios generate --bundle-id ${bundleId || "<bundle-id>"}${iosKind === "internal" ? " --distribution internal" : ""}`
      : "shipdeck credentials android import --keystore <path> --alias <alias>"
  const queued = (ssh ? planSshBuild : planBuild)({ root, project, profile, profileName, os, cache: options.cache })
  const buildNumber = os === "android" ? (project.androidVersionCode ?? project.buildNumber) : project.buildNumber
  const initial = store.insertBuild({
    os,
    profile: profileName,
    runner: runner.id,
    by,
    version: project.version,
    projectRoot: root,
    buildNumber: buildNumber + Number(framework !== "exact" && (profile.autoIncrement ?? false)),
    commit: "",
    branch: "",
    createdAt: now(),
    state: "running",
    progress: 0,
    steps: queued.map(({ name }) => ({ name, state: "queued" })),
  })
  const dir = buildDirectory(root, os, initial.id)
  const remote = ssh
    ? createSshBuildSpawn(
        root,
        { ...ssh, id: runner.id, os: runner.os },
        {
          artifactDir: dir,
          env: profile.env,
          extraExcludes:
            framework === "exact"
              ? ["/.exact/build"]
              : framework === "flutter"
                ? ["/build"]
                : framework === "kotlin"
                  ? ["/app/build"]
                  : undefined,
        },
      )
    : undefined
  const templateDir = buildDirectory(root, os, "{id}")
  const steps = queued.map((step) => ({
    ...step,
    argv: step.argv.map((arg) => (arg.startsWith(templateDir) ? dir + arg.slice(templateDir.length) : arg)),
    env: {
      ...step.env,
      ...secrets,
      ...(step.cacheKind === "gradle" && { GRADLE_USER_HOME: step.env?.GRADLE_USER_HOME }),
    },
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

  async function command(step: PlannedStep, argv = step.argv, observeOutput?: (line: string) => void): Promise<void> {
    log("step", argv.join(" "))
    if (build.state !== "running") return
    const running = remote
      ? remote.spawnStep(
          { ...step, argv },
          {
            exportMethod,
            androidVersionCode: step.name === "Gradle" && profile.autoIncrement ? initial.buildNumber : undefined,
            kotlin: framework === "kotlin",
          },
        )
      : spawn(argv, {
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
      readLines(stdout, (line) => {
        observeOutput?.(line)
        log("out", line)
      }),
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
  let iosSigning: IosSigning | undefined
  let androidSigning: Awaited<ReturnType<typeof gradleSigningArgs>> | undefined
  let sdkRoot: string | undefined
  async function runStep(step: PlannedStep): Promise<{ note?: string; hit?: boolean }> {
    if (remote) {
      await command(step)
      const glob = remote.artifactGlob(step)
      if (glob && build.state === "running") artifact = findArtifact(glob, false)
      return {}
    }
    const skip = (reason: string) => {
      log("out", reason)
      return { note: reason }
    }
    const pods = cacheRoot && step.cacheKind === "pods" ? podsCache(cacheRoot, root, step.cwd) : undefined
    switch (step.name) {
      case "Install dependencies":
        if (existsSync(expoPath)) return skip("Expo dependencies are already installed")
        break
      case "Prebuild":
        if (existsSync(join(root, os))) return skip(`${os}/ is already present`)
        break
      case "Pods":
        if (!existsSync(join(step.cwd, "Podfile"))) return skip("No Podfile found")
        if (cache && pods) {
          cache.total++
          const reused = await pods.reuse().catch(() => false)
          // CocoaPods integrates the workspace outside Pods/. A regenerated native project
          // still needs pod install to recreate its workspace even if the sandbox was restored.
          if (reused && readdirSync(step.cwd).some((entry) => entry.endsWith(".xcworkspace")))
            return { ...skip("cached"), hit: true }
        }
        break
      case "Archive":
        iosSigning = await installSigning({
          vault: vault ?? (await openVault(vaultDir())),
          bundleId,
          kind: iosKind,
          workDir: dir,
          spawn: signingSpawn,
          homeDir: signingHome,
        })
        break
      case "Export":
        if (!iosSigning) throw new Error("No signing credentials were installed for export.")
        writeFileSync(join(dir, "ExportOptions.plist"), exportOptions(exportMethod, bundleId, iosSigning))
        break
      case "Gradle": {
        if (!requiresAndroidSigning) break
        androidSigning = await gradleSigningArgs({ vault: vault ?? (await openVault(vaultDir())), workDir: dir })
        for (const [key, value] of Object.entries(androidSigning.env)) {
          if (!key.endsWith(".password") && !key.endsWith(".file")) continue
          for (const line of value.split(/\r?\n/)) if (line) secretValues.add(line)
        }
        break
      }
    }
    const restore =
      step.name === "Gradle" && profile.autoIncrement
        ? patchVersionCode(step.cwd, initial.buildNumber, skip, framework === "kotlin")
        : undefined
    try {
      const simulator = step.name === "Build"
      let argv =
        step.argv[0] === "xcodebuild" && step.argv[1] === "-workspace"
          ? workspaceArguments(step, profile.ios?.scheme)
          : step.argv
      if (framework === "swift" && argv[1] === "-project" && existsSync(join(root, "Podfile"))) {
        const workspace = xcodeContainers(root, "xcworkspace")[0]
        if (workspace) argv = [argv[0] ?? "xcodebuild", "-workspace", workspace, ...argv.slice(3)]
      }
      if (argv.includes("--export-options-plist")) {
        writeFileSync(
          join(dir, "ExportOptions.plist"),
          `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>method</key><string>${Bun.escapeHTML(exportMethod)}</string>
<key>signingStyle</key><string>automatic</string></dict></plist>`,
        )
      }
      let glob = step.artifactGlob
      let hit: boolean | undefined
      if (cache && cacheRoot && step.cacheKind === "derived") {
        const pathIndex = argv.indexOf("-derivedDataPath") + 1
        const originalPath = argv[pathIndex]
        const scheme = argv[4]
        const configuration = argv[6]
        if (originalPath && scheme && configuration) {
          // The workspace discovered after prebuild may have a different default scheme.
          const path = derivedDataPath(
            cacheRoot,
            root,
            scheme,
            configuration,
            simulator ? "iphonesimulator" : "iphoneos",
          )
          argv = argv.map((arg, at) => (at === pathIndex ? path : arg))
          if (glob?.startsWith(originalPath)) glob = path + glob.slice(originalPath.length)
          cache.total++
          hit = statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false
        }
      }
      if (step.name === "Archive" && iosSigning) {
        // A workspace-wide provisioning UUID would also apply to CocoaPods targets.
        // Xcode gives -xcconfig precedence and expands the lookup for each bundle ID.
        const settings = join(dir, "Signing.xcconfig")
        const key = bundleId.replace(/[^a-z0-9_]/gi, "_")
        writeFileSync(
          settings,
          [
            `SHIPDECK_PROFILE_${key} = ${iosSigning.profileUuid}`,
            "PROVISIONING_PROFILE_SPECIFIER = $(SHIPDECK_PROFILE_$(PRODUCT_BUNDLE_IDENTIFIER:c99extidentifier))",
            "",
          ].join("\n"),
        )
        await command(step, [
          ...argv.filter((arg) => arg !== "-allowProvisioningUpdates"),
          "-xcconfig",
          settings,
          "CODE_SIGN_STYLE=Manual",
          `DEVELOPMENT_TEAM=${iosSigning.teamId}`,
          `PROVISIONING_PROFILE_SPECIFIER=${iosSigning.profileUuid}`,
          `CODE_SIGN_IDENTITY=${iosSigning.codeSignIdentity}`,
        ])
      } else if (step.name === "Export") {
        await command(
          step,
          argv.filter((arg) => arg !== "-allowProvisioningUpdates"),
        )
      } else if (step.name === "Gradle") {
        const report = cache && step.cacheKind === "gradle" ? gradleCacheReport() : undefined
        if (cache && report) cache.total++
        const env = { ...step.env, ANDROID_HOME: sdkRoot, ANDROID_SDK_ROOT: sdkRoot, ...androidSigning?.env }
        if (androidSigning) {
          // On Linux /bin/sh may discard the dotted names Gradle uses for project properties.
          if (process.platform === "linux") argv = ["bash", ...argv]
          argv = [...argv, "--no-configuration-cache"]
        }
        await command({ ...step, env }, argv, report?.read)
        hit = report?.hit()
      } else {
        const env =
          framework !== "expo" && sdkRoot ? { ...step.env, ANDROID_HOME: sdkRoot, ANDROID_SDK_ROOT: sdkRoot } : step.env
        await command({ ...step, env }, argv)
      }
      if (build.state !== "running") return {}
      if (pods) {
        await pods.save().catch(() => {})
        hit = false
      }
      if (!glob) return { hit }
      const output = findArtifact(glob, framework === "exact" && os === "ios" ? undefined : simulator)
      if (statSync(output).isDirectory()) {
        const zip = join(dir, `${basename(output)}.zip`)
        await command(step, ["ditto", "-c", "-k", "--keepParent", output, zip])
        if (build.state === "running" && !existsSync(zip)) throw new Error(`No simulator ZIP found at ${zip}`)
        artifact = zip
      } else if (os === "android" || framework === "exact" || framework === "flutter") {
        // Preserve each recorded artifact when subsequent Gradle runs reuse the output directory.
        artifact = join(dir, basename(output))
        copyFileSync(output, artifact)
      } else {
        artifact = output
      }
      return { hit }
    } finally {
      restore?.()
    }
  }

  const expoPath = join(root, "node_modules", ".bin", process.platform === "win32" ? "expo.cmd" : "expo")
  // Flutter and Exact share generated files across platform builds.
  const done = serial(join(root, framework === "flutter" || framework === "exact" ? framework : os), async () => {
    let completed = 0
    try {
      if (build.state === "canceled") return build
      let xcodeVersion = runner.xcode
      if (!remote && framework !== "expo") {
        const env = { ...process.env, ...profile.env, ...secrets }
        const checked = await preflightToolchain(framework, os, root, env, which)
        sdkRoot = checked.sdkRoot
        xcodeVersion = checked.xcodeVersion
        // Profile or vault PATH settings can differ from the PATH used to render the plan.
        if (framework === "exact" && steps[0]) steps[0].argv[0] = "exact"
      }
      if (remote && framework !== "expo") {
        for (const tool of toolchainFor(framework, os)) {
          try {
            const output = await remote.probeTool(tool.argv, root, tool.name === "Android SDK")
            if (tool.name === "xcodebuild") xcodeVersion = output
          } catch {
            throw new Error(missingToolMessage(tool))
          }
        }
      }
      if (os === "ios" && profile.distribution === "store" && !simulatorBuild) {
        const requirement = xcodeRequirement(xcodeVersion ?? "", new Date(now()))
        if (!requirement.ok) log("err", `warning: ${requirement.message}`)
        else if (requirement.nextWarning) log("out", `note: ${requirement.nextWarning} (ITMS-90725)`)
      }
      if (!remote && framework === "expo" && os === "android") {
        const native = join(root, os)
        const env = { ...process.env, ...profile.env, ...secrets }
        index = steps.findIndex(({ name }) => name === "Gradle")
        if (!javaVersion(env, existsSync(native) ? native : root)) throw new Error("No Java runtime found")
        sdkRoot = androidSdk(env, native)
        if (!sdkRoot) throw new Error("SDK location not found")
      }
      if (
        !remote &&
        requiresIosSigning &&
        (!bundleId || !hasIosSigning(vault ?? signingMetadata(), bundleId, iosKind))
      ) {
        index = steps.findIndex(({ name }) => name === "Archive")
        throw new SigningMissing(
          bundleId
            ? "No current iOS signing credentials match the bundle ID and distribution."
            : framework === "expo"
              ? "Set expo.ios.bundleIdentifier before generating signing credentials."
              : "Set PRODUCT_BUNDLE_IDENTIFIER before generating signing credentials.",
        )
      }
      if (
        !remote &&
        requiresAndroidSigning &&
        !(vault ?? signingMetadata()).has(androidSigningScope, androidKeystoreName)
      ) {
        index = steps.findIndex(({ name }) => name === "Gradle")
        throw new SigningMissing("The vault has no Android signing keystore.")
      }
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
          const { note, hit } = await runStep(step)
          if (build.state !== "running") return
          completed++
          updateStep("ok", note)
          if (cache && hit !== undefined) {
            const elapsed = build.steps[at]?.durationMs ?? 0
            if (hit) {
              cache.hits++
              const baseline = store.uncachedStepDuration(root, os, step.name)
              if (baseline !== undefined) cache.savedMs += Math.max(0, baseline - elapsed)
            } else {
              store.recordUncachedStep(root, os, step.name, elapsed)
            }
          }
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
      // A remote build's native tree lives on the runner, so its fingerprint can't be taken here.
      if (!remote && frameworkSupportsUpdates(framework) && hasFingerprintTool(root)) {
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
      if (build.state === "running") {
        update({
          state: "ok",
          progress: 100,
          finishedAt: now(),
          artifact,
          cache,
          xcodeVersion: os === "ios" ? xcodeVersion : undefined,
        })
      }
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
        cache,
        progress: Math.round((completed / steps.length) * 100),
        // Known rules over the whole log, then the generic fallback over its tail.
        triage:
          error instanceof SigningMissing
            ? {
                summary: "Signing missing",
                title: "Signing missing",
                cause: message,
                fix: `Run ${signingFix}`,
                logLine: line.n,
                logTotal: line.n,
              }
            : (knownCause(store.readLog(initial.id), { os, runner: runner.id, toolchain: runner }) ??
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
              }),
      })
    } finally {
      clearTimeout(progressTimer)
      try {
        await iosSigning?.cleanup()
      } catch {
        log("err", "Could not finish cleaning up the temporary iOS signing files.")
      } finally {
        androidSigning?.cleanup()
        await remote?.dispose()
      }
    }
    return build
  })

  return {
    build: initial,
    done: done.then(async () => {
      if (cache) {
        const summary = log("out", `cache ${cache.hits}/${cache.total} hit · saved ${duration(cache.savedMs)}`)
        if (build.triage) update({ triage: { ...build.triage, logTotal: summary.n } })
      }
      const finished = build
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
        cache,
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
export function startBuildAll(options: Omit<StartBuildOptions, "os">): [RunningBuild, ...RunningBuild[]] {
  const [first, ...others] = frameworkPlatforms[options.project.framework ?? "expo"]
  if (!first) throw new Error("No supported build platforms.")
  return [startBuild({ ...options, os: first }), ...others.map((os) => startBuild({ ...options, os }))]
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
