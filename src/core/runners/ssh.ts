import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync } from "node:fs"
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path"
import { z } from "zod"
import type { BuildPlanOptions, PlannedStep } from "../build/plan"
import { planBuild } from "../build/plan"
import type { startBuild } from "../build/run"
import type { Runner } from "../model"

export const sshRunnerSchema = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)
    .refine((id) => id !== "local"),
  kind: z.literal("ssh").optional(),
  host: z.string(),
  user: z.string().optional(),
  port: z.number().int().min(1).max(65535).optional(),
  path: z.string().optional(),
  os: z.enum(["macos", "linux"]).optional(),
  workdir: z.string().optional(),
})

export type SshRunnerConfig = z.infer<typeof sshRunnerSchema>
type BuildSpawn = NonNullable<Parameters<typeof startBuild>[0]["spawn"]>
const bunSpawn: BuildSpawn = (argv, options) => Bun.spawn(argv, options)
const minute = 60_000

/** Quote one literal shell word, including empty strings and embedded newlines. */
export function quotePosix(value: string): string {
  if (value.includes("\0")) throw new Error("SSH arguments cannot contain NUL.")
  return `'${value.replaceAll("'", "'\"'\"'")}'`
}

function destination(runner: SshRunnerConfig) {
  // Existing configurations may include the username in host. Reject SSH/rsync option syntax.
  const match = /^(?:([a-zA-Z0-9_][a-zA-Z0-9_.-]*)@)?([a-zA-Z0-9][a-zA-Z0-9.-]*|\[[a-fA-F0-9:]+\])$/.exec(runner.host)
  if (!match || (runner.user && (match[1] || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(runner.user)))) {
    throw new Error("Invalid SSH host or user.")
  }
  const user = runner.user ?? match[1]
  return {
    ssh: `${user ? `${user}@` : ""}${match[2]?.replace(/^\[|\]$/g, "")}`,
    rsync: `${user ? `${user}@` : ""}${match[2]}`,
  }
}

function workdir(runner: SshRunnerConfig): string {
  const path = runner.path ?? runner.workdir ?? `.shipdeck/runners/${runner.id}`
  const normalized = posix.normalize(path).replace(/\/$/, "")
  if (
    !normalized ||
    Array.from(path).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    normalized.startsWith("-") ||
    normalized.startsWith("~") ||
    path.split("/").some((part) => part === "..") ||
    normalized === "."
  ) {
    throw new Error("Use a dedicated SSH runner directory, relative to the remote home or absolute.")
  }
  return normalized
}

/** Read just runner settings so the CLI also accepts kind/user/port/path with the legacy project schema. */
export async function readSshRunners(root: string): Promise<SshRunnerConfig[]> {
  const file = Bun.file(join(root, "shipdeck.json"))
  if (!(await file.exists())) return []
  const { runners = [] } = z.object({ runners: z.array(sshRunnerSchema).optional() }).parse(await file.json())
  const ids = new Set<string>()
  for (const runner of runners) {
    if (ids.has(runner.id)) throw new Error("Duplicate SSH runner ID.")
    ids.add(runner.id)
    destination(runner)
    workdir(runner)
  }
  return runners
}

function sshOptions(runner: SshRunnerConfig) {
  return ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", ...(runner.port ? ["-p", String(runner.port)] : [])]
}

function ssh(runner: SshRunnerConfig, script: string): string[] {
  return ["ssh", ...sshOptions(runner), destination(runner).ssh, script]
}

function rsync(runner: SshRunnerConfig, flags: string[], directory: string, local: string, download = false) {
  const dest = destination(runner).rsync
  // Apple’s bundled rsync lacks -s. Put complex paths in a quoted remote cd and give rsync a fixed operand.
  const direct = /^[a-zA-Z0-9_./-]+$/.test(directory)
  const remote = `${dest}:${direct ? directory : "./"}`
  return [
    "rsync",
    "-az",
    "-e",
    ["ssh", ...sshOptions(runner)].join(" "),
    ...(direct ? [] : ["--rsync-path", `cd ${quotePosix(directory)} && exec rsync`]),
    ...flags,
    "--safe-links",
    "--",
    ...(download ? [remote, local] : [local, remote]),
  ]
}

function command(spawn: BuildSpawn, argv: string[], cwd: string, timeout: number) {
  return spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout, killSignal: "SIGKILL" })
}

const probeScript = String.raw`printf 'os=%s\n' "$(uname -s)"
printf 'osVersion=%s\n' "$(sw_vers -productVersion 2>/dev/null || uname -r)"
printf 'cores=%s\n' "$(getconf _NPROCESSORS_ONLN 2>/dev/null)"
printf 'xcode=%s\n' "$(xcodebuild -version 2>/dev/null | sed -n '1s/^Xcode //p')"
printf 'jdk=%s\n' "$(java -version 2>&1 | sed -n '1s/.*version "\([^"]*\)".*/\1/p')"
printf 'node=%s\n' "$(node --version 2>/dev/null | sed 's/^v//')"
printf 'android=%s\n' "$(ls "$ANDROID_HOME/platforms" "$ANDROID_SDK_ROOT/platforms" "$HOME/Android/Sdk/platforms" 2>/dev/null | sed -n 's/^android-//p' | sort -n | tail -1)"
printf 'exact=%s\n' "$(exact --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -1)"
printf 'flutter=%s\n' "$(flutter --version 2>/dev/null | sed -n '1s/^Flutter \([^ ]*\).*/\1/p')"`

export async function probeSshRunner(runner: SshRunnerConfig, spawn = bunSpawn): Promise<Runner> {
  const state: Runner = {
    id: runner.id,
    kind: "ssh",
    host: destination(runner).rsync,
    os: runner.os ?? "linux",
    ssh: runner,
    osVersion: "",
    cores: 0,
    online: false,
    busy: 0,
  }
  try {
    const child = command(spawn, ssh(runner, probeScript), process.cwd(), 20_000)
    const [out, , code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    if (code !== 0) return state
    const values = new Map(
      out.split(/\r?\n/).map((line) => {
        const at = line.indexOf("=")
        return [line.slice(0, at), line.slice(at + 1)]
      }),
    )
    const os = values.get("os")
    if (os !== "Darwin" && os !== "Linux") return state
    return {
      ...state,
      online: true,
      os: os === "Darwin" ? "macos" : "linux",
      osVersion: values.get("osVersion") ?? "",
      cores: Number(values.get("cores")) || 0,
      xcode: values.get("xcode") || undefined,
      jdk: values.get("jdk") || undefined,
      node: values.get("node") || undefined,
      androidSdk: values.get("android") || undefined,
      exact: values.get("exact") || undefined,
      flutter: values.get("flutter") || undefined,
    }
  } catch {
    return state
  }
}

const excludes = [
  "node_modules",
  ".shipdeck",
  "ios/build",
  "android/build",
  "android/app/build",
  ".git",
  ".env",
  ".env.*",
]
function syncArgs(runner: SshRunnerConfig, path: string, extraExcludes: string[] = []) {
  return rsync(
    runner,
    ["--delete", ...[...excludes, ...extraExcludes].flatMap((pattern) => ["--exclude", pattern])],
    `${path}/`,
    "./",
  )
}

/** Mirror a project into a dedicated directory. Preserve excluded directories on the destination. */
export async function syncSshProject(root: string, runner: SshRunnerConfig, spawn = bunSpawn): Promise<void> {
  const path = workdir(runner)
  for (const argv of [ssh(runner, `mkdir -p -- ${quotePosix(path)}`), syncArgs(runner, path)]) {
    const child = command(spawn, argv, root, 15 * minute)
    const [code] = await Promise.all([child.exited, child.stdout.pipeTo(discard()), child.stderr.pipeTo(discard())])
    if (code !== 0) throw new Error("SSH project sync failed.")
  }
}

function discard() {
  return new WritableStream<Uint8Array>()
}

/** The rsync mirror excludes node_modules, so plan an install even when the local tree has Expo. */
export function planSshBuild(options: BuildPlanOptions): PlannedStep[] {
  const steps = planBuild({ ...options, cache: { enabled: false } })
  if (options.project.framework && options.project.framework !== "expo")
    return steps.map((step) => (step.name === "Exact" ? { ...step, argv: ["exact", ...step.argv.slice(1)] } : step))
  if (steps[0]?.name === "Install dependencies") return steps
  const has = (lock: string) => existsSync(join(options.root, lock))
  const argv =
    has("bun.lock") || has("bun.lockb")
      ? ["bun", "install"]
      : has("pnpm-lock.yaml")
        ? ["pnpm", "install", "--frozen-lockfile"]
        : has("yarn.lock")
          ? ["yarn", "install", "--frozen-lockfile"]
          : ["npm", "ci"]
  return [{ name: "Install dependencies", cwd: options.root, argv, timeoutMs: 15 * minute }, ...steps]
}

/** A build gets its own mirror. Cancelling it cannot kill or overwrite another build on the same host. */
export function createSshBuildSpawn(
  root: string,
  runner: SshRunnerConfig,
  {
    artifactDir,
    env = {},
    spawn = bunSpawn,
    extraExcludes,
  }: { artifactDir?: string; env?: Record<string, string>; spawn?: BuildSpawn; extraExcludes?: string[] } = {},
) {
  root = resolve(root)
  const path = posix.join(workdir(runner), `.shipdeck-job-${randomUUID()}`)
  const base = path.startsWith("/") ? quotePosix(path) : `"$HOME"/${quotePosix(path)}`
  const pidFile = `"$work/.shipdeck-step.pid"`
  let started = false
  let synced = false

  function localRelative(local: string) {
    const part = relative(root, local)
    if (part === ".." || part.startsWith(`..${sep}`) || isAbsolute(part))
      throw new Error("Path is outside the SSH project.")
    return part.split(sep).join("/")
  }

  function remoteWord(word: string) {
    const prefix = word.startsWith(root + sep) ? "" : word.slice(0, word.indexOf("=") + 1)
    const value = word.slice(prefix.length)
    if (value === root || value.startsWith(root + sep)) {
      const subpath = localRelative(value).replace(
        /(node_modules\/\.bin\/expo)\.cmd$|(^android\/gradlew|^gradlew)\.bat$/,
        "$1$2",
      )
      return `${quotePosix(prefix)}"$work"/${quotePosix(subpath)}`
    }
    return quotePosix(word)
  }

  function artifactGlob(step: PlannedStep): string | undefined {
    if (!step.artifactGlob) return
    const glob =
      step.name === "Build" ? `${step.artifactGlob}.zip` : step.artifactGlob.replace("{ipa,app}", "{ipa,app.zip}")
    return artifactDir ? join(artifactDir, basename(glob)) : glob
  }

  function launch(
    argv: string[],
    options: Parameters<BuildSpawn>[1],
    step?: PlannedStep,
    {
      androidVersionCode,
      exportMethod,
      kotlin,
      androidSdk,
      java,
    }: {
      androidVersionCode?: number
      exportMethod?: string
      kotlin?: boolean
      androidSdk?: boolean
      java?: boolean
    } = {},
  ): ReturnType<BuildSpawn> {
    const dir = localRelative(options.cwd)
    const exportAt = argv.findIndex((arg) => arg === "-exportOptionsPlist" || arg === "--export-options-plist")
    const plist = exportAt < 0 ? undefined : argv[exportAt + 1]
    const exportPath = plist && localRelative(plist)
    const exportSettings =
      exportPath && exportMethod
        ? `mkdir -p -- "$work"/${quotePosix(posix.dirname(exportPath))} &&
        printf '%s' ${quotePosix(`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>method</key><string>${Bun.escapeHTML(exportMethod)}</string>
<key>signingStyle</key><string>automatic</string></dict></plist>`)} > "$work"/${quotePosix(exportPath)} || exit 1; `
        : ""
    const localArtifact = step && artifactGlob(step)
    const artifact = step?.artifactGlob && localRelative(step.artifactGlob)
    const envArgs = Object.entries({ ...env, CI: "1" }).map(([key, value]) => {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) throw new Error("Invalid remote build environment name.")
      return quotePosix(`${key}=${value}`)
    })
    const patchPattern = kotlin
      ? String.raw`s/^\([[:space:]]*versionCode[[:space:]=()]*\)[0-9][0-9]*/\1${androidVersionCode}/`
      : String.raw`s/^\([[:space:]]*versionCode[[:space:]]*\)[0-9][0-9]*/\1${androidVersionCode}/`
    const patch =
      androidVersionCode === undefined
        ? ""
        : (kotlin
            ? 'gradle=app/build.gradle; if [ ! -f "$gradle" ]; then gradle=app/build.gradle.kts; fi; '
            : "gradle=app/build.gradle; ") +
          `sed -e ${quotePosix(patchPattern)} "$gradle" > "$gradle.shipdeck" && mv "$gradle.shipdeck" "$gradle" || exit 1; `
    const sdkCheck = String.raw`sdk=$(sed -n 's/^[[:space:]]*sdk\.dir[[:space:]]*=[[:space:]]*//p' local.properties 2>/dev/null | head -n 1)
    if [ -z "$sdk" ]; then
      sdk=$(sed -n 's/^[[:space:]]*sdk\.dir[[:space:]]*=[[:space:]]*//p' android/local.properties 2>/dev/null | head -n 1)
      case "$sdk" in ""|/*) ;; *) sdk="android/$sdk" ;; esac
    fi
    for candidate in "$sdk" "$ANDROID_HOME" "$ANDROID_SDK_ROOT" "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do
      if [ -n "$candidate" ] && { [ -d "$candidate/platforms" ] || [ -d "$candidate/platform-tools" ] ||
        [ -d "$candidate/cmdline-tools" ] || [ -d "$candidate/build-tools" ]; }; then exit 0; fi
    done
    exit 1`
    const commandWords = java ? [`"\${JAVA_HOME:+$JAVA_HOME/bin/}java"`, "-version"] : argv.map(remoteWord)
    const invoke = ["env", ...envArgs, ...commandWords].join(" ")
    const invokeWithEnvironment = java || androidSdk ? `export ${envArgs.join(" ")}; ` : ""
    // Package on the Mac so clients can retrieve simulator bundles with symlinks intact.
    const packageApp =
      artifact && (step?.name === "Build" || artifact.endsWith("{ipa,app}"))
        ? `${invoke} && for app in "$work"/${quotePosix(posix.dirname(artifact))}/*.app; do
          if [ -d "$app" ]; then ditto -c -k --keepParent "$app" "$app.zip" || exit 1; fi
        done`
        : `exec ${invoke}`
    const script =
      `work=${base}; cd "$work"/${quotePosix(dir)} || exit 1; ` +
      (step?.name === "Pods" ? "if [ ! -f Podfile ]; then exit 0; fi; " : "") +
      patch +
      exportSettings +
      invokeWithEnvironment +
      `(${androidSdk ? sdkCheck : packageApp}) & child=$!; printf '%s\\n' "$child" > ${pidFile}; wait "$child"; result=$?; rm -f ${pidFile}; exit "$result"`
    const out = new TransformStream<Uint8Array>()
    const err = new TransformStream<Uint8Array>()
    let running: ReturnType<BuildSpawn> | undefined
    let remoteRunning = false
    let cancellation: "SIGTERM" | "SIGKILL" | undefined
    let cleanup: Promise<unknown> | undefined

    function kill(signal: "SIGTERM" | "SIGKILL") {
      cancellation = signal
      running?.kill(signal)
      if (remoteRunning && !cleanup) {
        // The SSH channel closing is insufficient for background tools that keep running on the host.
        // Walk the process tree from the PID recorded by this private workspace.
        const cancelScript = `work=${base}; file=${pidFile}; i=0; while [ ! -s "$file" ] && [ "$i" -lt 5 ]; do sleep 1; i=$((i+1)); done
          test -s "$file" || exit 0
          read -r child < "$file"
          case "$child" in ''|*[!0-9]*) exit 1;; esac
          pids=$(ps -axo pid=,ppid= | awk -v root="$child" '{ parent[$1]=$2 } END { print root; for (pid in parent) { p=parent[pid]; while (p>1 && p!=root) p=parent[p]; if(p==root) print pid } }')
          kill -KILL $pids 2>/dev/null || :`
        cleanup = (async () => {
          const child = command(spawn, ssh(runner, cancelScript), root, 20_000)
          await Promise.allSettled([child.exited, child.stdout.pipeTo(discard()), child.stderr.pipeTo(discard())])
        })().catch(() => {})
      }
    }

    async function run(args: string[], timeout: number, executeRemote = false): Promise<number> {
      if (cancellation) return cancellation === "SIGKILL" ? 137 : 143
      const child = command(spawn, args, root, timeout)
      running = child
      remoteRunning = executeRemote
      const streams = new AbortController()
      // SSH must have time to send the remote kill after the step's own deadline.
      const timer = executeRemote ? setTimeout(() => kill("SIGKILL"), Math.max(0, timeout - 50)) : undefined
      try {
        const results = await Promise.allSettled([
          child.exited.then((code) => {
            // The OS may leave inherited descriptors open after a forced exit.
            if (cancellation || code === 137 || code === 143) {
              streams.abort()
            }
            return code
          }),
          child.stdout.pipeTo(out.writable, { preventClose: true, preventAbort: true, signal: streams.signal }),
          child.stderr.pipeTo(err.writable, { preventClose: true, preventAbort: true, signal: streams.signal }),
        ])
        return results[0]?.status === "fulfilled" ? results[0].value : 1
      } finally {
        clearTimeout(timer)
        running = undefined
      }
    }

    const exited = (async () => {
      try {
        if (!synced) {
          started = true
          const mkdir = await run(ssh(runner, `umask 077; mkdir -p -- ${base}`), 20_000)
          if (mkdir) return mkdir
          const sync = await run(syncArgs(runner, path, extraExcludes), 15 * minute)
          if (sync) return sync
          synced = true
        }
        const exit = await run(ssh(runner, script), options.timeout, true)
        remoteRunning = false
        if (cancellation) return cancellation === "SIGKILL" ? 137 : 143
        if (exit || !artifact || !localArtifact) return exit
        const localDir = dirname(localArtifact)
        mkdirSync(localDir, { recursive: true })
        const pattern = basename(localArtifact)
        const alternatives = /^(.*)\{([^{}]+)\}$/.exec(pattern)
        const includes = alternatives?.[2]?.split(",").map((end) => `${alternatives[1]}${end}`) ?? [pattern]
        return await run(
          rsync(
            runner,
            [...includes.flatMap((include) => ["--include", `/${include}`]), "--exclude", "*"],
            `${path}/${posix.dirname(artifact)}/`,
            `${localDir}${sep}`,
            true,
          ),
          15 * minute,
        )
      } catch {
        return 1
      } finally {
        await cleanup
        // Closing while the caller is cancelling either readable is safe.
        await Promise.allSettled([out.writable.close(), err.writable.close()])
      }
    })()
    return { stdout: out.readable, stderr: err.readable, exited, kill }
  }

  const buildSpawn: BuildSpawn = (argv, options) => launch(argv, options)
  return Object.assign(buildSpawn, {
    artifactGlob,
    async probeTool(argv: string[], cwd: string, androidSdk = false) {
      const base = {
        cwd,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: 20_000,
        killSignal: "SIGKILL",
      } as const
      const child = launch(argv, base, undefined, { androidSdk, java: argv[0] === "java" })
      const [out, , code] = await Promise.all([
        new Response(child.stdout).text(),
        child.stderr.pipeTo(discard()),
        child.exited,
      ])
      if (code !== 0) throw new Error("SSH toolchain probe failed.")
      return out.trim()
    },
    spawnStep(step: PlannedStep, settings?: { androidVersionCode?: number; exportMethod?: string; kotlin?: boolean }) {
      return launch(
        step.argv,
        {
          cwd: step.cwd,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
          timeout: step.timeoutMs,
          killSignal: "SIGKILL",
        },
        step,
        settings,
      )
    },
    async dispose() {
      if (!started) return
      try {
        const child = command(spawn, ssh(runner, `rm -rf -- ${base}`), root, 20_000)
        await Promise.allSettled([child.exited, child.stdout.pipeTo(discard()), child.stderr.pipeTo(discard())])
      } catch {
        // A disconnected runner cannot remove the workspace until it is reachable again.
      }
    },
  })
}
