import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { androidSdk, javaVersion } from "../build/android"
import type { Framework, Os } from "../model"

interface Tool {
  name: string
  argv: string[]
  installUrl: string
}

const exact = { name: "exact", argv: ["exact", "--version"], installUrl: "https://github.com/expo/exact" }
const flutter = {
  name: "flutter",
  argv: ["flutter", "--version"],
  installUrl: "https://docs.flutter.dev/get-started/install",
}
const xcode = { name: "xcodebuild", argv: ["xcodebuild", "-version"], installUrl: "https://developer.apple.com/xcode/" }
const java = { name: "Java", argv: ["java", "-version"], installUrl: "https://adoptium.net/" }
const sdk = {
  name: "Android SDK",
  argv: ["sdkmanager", "--version"],
  installUrl: "https://developer.android.com/studio",
}

/** Exact and Flutter invoke native tools for the selected platform. */
export function toolchainFor(framework: Framework, os: Os): Tool[] {
  if ((framework === "swift" && os === "android") || (framework === "kotlin" && os === "ios")) return []
  const native = os === "ios" ? [xcode] : [java, sdk]
  if (framework === "exact") return [exact, ...native]
  if (framework === "flutter") return [flutter, ...native]
  return native
}

export function missingToolMessage(tool: Tool): string {
  return `${tool.name} isn't installed. ShipDeck doesn't install toolchains: get it from ${tool.installUrl}.`
}

export async function preflightToolchain(
  framework: Framework,
  os: Os,
  root: string,
  env: Record<string, string | undefined>,
  which: typeof Bun.which = Bun.which,
): Promise<{ sdkRoot?: string; xcodeVersion?: string }> {
  const native = framework === "kotlin" ? root : resolve(root, "android")
  const cwd = existsSync(native) ? native : root
  let sdkRoot: string | undefined
  let xcodeVersion: string | undefined
  for (const tool of toolchainFor(framework, os)) {
    if (tool === java) {
      if (!javaVersion(env, cwd)) throw new Error(missingToolMessage(tool))
    } else if (tool === sdk) {
      sdkRoot = androidSdk(env, native)
      if (!sdkRoot) throw new Error(missingToolMessage(tool))
    } else {
      const [exe = "", ...args] = tool.argv
      const path = which(exe, { PATH: env.PATH, cwd: root })
      if (!path) throw new Error(missingToolMessage(tool))
      if (tool === xcode) {
        const child = Bun.spawn([path, ...args], {
          cwd: root,
          env,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "ignore",
          timeout: 5_000,
          killSignal: "SIGKILL",
        })
        const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
        if (code !== 0) throw new Error(missingToolMessage(tool))
        xcodeVersion = stdout.trim()
      }
    }
  }
  return { sdkRoot, xcodeVersion }
}
