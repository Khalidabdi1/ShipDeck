import { existsSync } from "node:fs"
import { join } from "node:path"
import type { resolveProfile } from "../config"
import type { Os, Project } from "../model"

export interface BuildPlanOptions {
  root: string
  project: Project
  profileName: string
  profile: ReturnType<typeof resolveProfile>
  os: Os
  buildId?: number
}

export interface PlannedStep {
  name: string
  cwd: string
  argv: string[]
  env?: Record<string, string | undefined>
  timeoutMs: number
  artifactGlob?: string
}

const MINUTE = 60_000

export function buildDirectory(root: string, os: Os, id: number | string): string {
  return join(root, ".shipdeck", "build", `${os}-${id}`)
}

function installCommand(root: string): string[] {
  if (["bun.lock", "bun.lockb"].some((lock) => existsSync(join(root, lock)))) return ["bun", "install"]
  if (existsSync(join(root, "pnpm-lock.yaml"))) return ["pnpm", "install", "--frozen-lockfile"]
  if (existsSync(join(root, "yarn.lock"))) return ["yarn", "install", "--frozen-lockfile"]
  return ["npm", "ci"]
}

/** Plan commands without generating native files. The runner resolves the workspace after Pods. */
export function planBuild({ root, project, profile, os, buildId }: BuildPlanOptions): PlannedStep[] {
  const steps: PlannedStep[] = []
  const env = { ...process.env, ...profile.env, CI: "1" }
  const add = (name: string, cwd: string, argv: string[], minutes: number, artifactGlob?: string) => {
    steps.push({ name, cwd, argv, env, timeoutMs: minutes * MINUTE, ...(artifactGlob && { artifactGlob }) })
  }
  const dir = buildDirectory(root, os, buildId ?? "{id}")
  const native = join(root, os)
  const expo = join(root, "node_modules", ".bin", process.platform === "win32" ? "expo.cmd" : "expo")
  const prebuild = !existsSync(native)
  if (!existsSync(expo)) add("Install dependencies", root, installCommand(root), 15)
  if (prebuild) add("Prebuild", root, [expo, "prebuild", "--platform", os, "--no-install"], 10)

  if (os === "android") {
    const apk = profile.android?.buildType === "apk"
    const task = profile.android?.gradleTask ?? (apk ? ":app:assembleRelease" : ":app:bundleRelease")
    const gradle = join(native, process.platform === "win32" ? "gradlew.bat" : "gradlew")
    const artifact = join(native, "app", "build", "outputs", apk ? "apk/release/*.apk" : "bundle/release/*.aab")
    add("Gradle", native, [gradle, task, "--console=plain"], 90, artifact)
    return steps
  }

  if (prebuild || existsSync(join(native, "Podfile"))) add("Pods", native, ["pod", "install"], 20)
  const simulator = profile.ios?.simulator || profile.distribution === "simulator"
  // Expo normally removes punctuation from its generated Xcode project name.
  const workspaceName = existsSync(join(native, `${project.name}.xcworkspace`))
    ? project.name
    : project.name.replace(/[^a-z0-9]/gi, "")
  const scheme = profile.ios?.scheme ?? workspaceName
  // Like EAS: Release (JS bundle embedded, runs on its own) unless this is a dev client, whose
  // Debug build loads JS from a running Metro server.
  const cfg = profile.ios?.configuration ?? (profile.devClient ? "Debug" : "Release")
  const xcode = [
    "xcodebuild",
    "-workspace",
    join(native, `${workspaceName}.xcworkspace`),
    "-scheme",
    scheme,
    "-configuration",
    cfg,
  ]
  if (profile.autoIncrement) xcode.push(`CURRENT_PROJECT_VERSION=${project.buildNumber + 1}`)
  if (simulator) {
    const derivedData = join(dir, "dd")
    add(
      "Build",
      native,
      [...xcode, "-sdk", "iphonesimulator", "-derivedDataPath", derivedData, "build"],
      90,
      join(derivedData, "Build", "Products", `${cfg}-iphonesimulator`, "*.app"),
    )
  } else {
    const archive = join(dir, "App.xcarchive")
    const exported = join(dir, "export")
    add(
      "Archive",
      native,
      [
        ...xcode,
        "-destination",
        "generic/platform=iOS",
        "-archivePath",
        archive,
        "archive",
        "-allowProvisioningUpdates",
      ],
      90,
    )
    add(
      "Export",
      native,
      [
        "xcodebuild",
        "-exportArchive",
        "-archivePath",
        archive,
        "-exportPath",
        exported,
        "-exportOptionsPlist",
        join(dir, "ExportOptions.plist"),
        "-allowProvisioningUpdates",
      ],
      90,
      join(exported, "*.ipa"),
    )
  }
  return steps
}
