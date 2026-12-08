import { readdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

type Env = Record<string, string | undefined>

/** Resolve the Java executable the Gradle wrapper will use. */
export function javaVersion(env: Env = process.env, cwd?: string): string | undefined {
  try {
    const java = env.JAVA_HOME
      ? resolve(cwd ?? process.cwd(), env.JAVA_HOME, "bin", process.platform === "win32" ? "java.exe" : "java")
      : "java"
    const result = Bun.spawnSync([java, "-version"], {
      env,
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 3_000,
      killSignal: "SIGKILL",
    })
    if (result.success)
      return `${result.stderr.toString()}\n${result.stdout.toString()}`.match(/\bversion\s+"([^"]+)"/)?.[1]
  } catch {
    // A missing or broken Java installation can fail before producing any output.
  }
}

/** Highest installed Android platform, e.g. "36" from platforms/android-36. */
export function latestAndroidPlatform(sdkRoot: string): string | undefined {
  try {
    const levels = readdirSync(join(sdkRoot, "platforms"))
      .flatMap((dir) => /^android-(\d+)$/.exec(dir)?.[1] ?? [])
      .map(Number)
    if (levels.length) return String(Math.max(...levels))
  } catch {
    // The SDK can be present before platforms have been downloaded.
  }
}

/** Find the SDK in Gradle's project settings, the build environment or the macOS default. */
export function androidSdk(env: Env = process.env, native?: string): string | undefined {
  let local: string | undefined
  if (native) {
    try {
      local = readFileSync(join(native, "local.properties"), "utf8")
        .match(/^\s*sdk\.dir\s*=\s*(.+)$/m)?.[1]
        ?.trim()
        .replace(/\\([\\ :])/g, "$1")
    } catch {
      // Managed Expo apps may have no native tree yet.
    }
  }
  const candidates = [
    local,
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    join(env.HOME || homedir(), "Library", "Android", "sdk"),
  ]
  for (const candidate of candidates) {
    if (!candidate) continue
    const path = resolve(native ?? process.cwd(), candidate)
    if (
      ["platforms", "platform-tools", "cmdline-tools", "build-tools"].some((dir) => {
        try {
          return statSync(join(path, dir), { throwIfNoEntry: false })?.isDirectory()
        } catch {
          return false
        }
      })
    )
      return path
  }
}
