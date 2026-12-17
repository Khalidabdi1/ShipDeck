import { existsSync } from "node:fs"
import { join } from "node:path"
import { xcodeContainers } from "../../frameworks/detect"
import { cacheDir } from "../../paths"
import { derivedDataPath } from "../cache"
import { type BuildPlanOptions, buildDirectory, type PlannedStep } from "../plan"

const MINUTE = 60_000

export function planSwift({ root, project, profile, os, buildId, cache }: BuildPlanOptions): PlannedStep[] {
  const cacheRoot = cache?.enabled === false ? undefined : cacheDir()
  const steps: PlannedStep[] = []
  const env = { ...process.env, ...profile.env, CI: "1" }
  const add = (name: string, cwd: string, argv: string[], minutes: number, extras: Partial<PlannedStep> = {}) => {
    steps.push({ name, cwd, argv, env, timeoutMs: minutes * MINUTE, ...extras })
  }
  const dir = buildDirectory(root, os, buildId ?? "{id}")
  if (existsSync(join(root, "Podfile")))
    add("Pods", root, ["pod", "install"], 20, cacheRoot ? { cacheKind: "pods" } : {})
  const simulator = profile.ios?.simulator || profile.distribution === "simulator"
  const workspaces = xcodeContainers(root, "xcworkspace")
  const projects = xcodeContainers(root, "xcodeproj")
  const select = (paths: string[], extension: string) =>
    paths.find((path) => path === join(root, `${project.name}.${extension}`)) ?? paths[0]
  const workspace = select(workspaces, "xcworkspace")
  const xcodeProject = select(projects, "xcodeproj")
  if (!workspace && !xcodeProject) throw new Error("No Xcode workspace or project found.")
  const scheme = profile.ios?.scheme ?? project.name
  const cfg = profile.ios?.configuration ?? (profile.devClient ? "Debug" : "Release")
  const xcode = [
    "xcodebuild",
    ...(workspace ? ["-workspace", workspace] : ["-project", xcodeProject ?? ""]),
    "-scheme",
    scheme,
    "-configuration",
    cfg,
  ]
  if (profile.autoIncrement) xcode.push(`CURRENT_PROJECT_VERSION=${project.buildNumber + 1}`)
  const sdk = simulator ? "iphonesimulator" : "iphoneos"
  const cachedDerivedData = cacheRoot && derivedDataPath(cacheRoot, root, scheme, cfg, sdk)
  const derivedCache = cacheRoot ? { cacheKind: "derived" as const } : {}
  if (simulator) {
    const derivedData = cachedDerivedData || join(dir, "dd")
    add("Build", root, [...xcode, "-sdk", "iphonesimulator", "-derivedDataPath", derivedData, "build"], 90, {
      ...derivedCache,
      artifactGlob: join(derivedData, "Build", "Products", `${cfg}-iphonesimulator`, "*.app"),
    })
  } else {
    const archive = join(dir, "App.xcarchive")
    const exported = join(dir, "export")
    add(
      "Archive",
      root,
      [
        ...xcode,
        "-destination",
        "generic/platform=iOS",
        ...(cachedDerivedData ? ["-derivedDataPath", cachedDerivedData] : []),
        "-archivePath",
        archive,
        "archive",
        "-allowProvisioningUpdates",
      ],
      90,
      derivedCache,
    )
    add(
      "Export",
      root,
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
      { artifactGlob: join(exported, "*.ipa") },
    )
  }
  return steps
}
