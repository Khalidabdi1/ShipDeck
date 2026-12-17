import { join } from "node:path"
import { cacheDir } from "../../paths"
import type { BuildPlanOptions, PlannedStep } from "../plan"

export function planKotlin({ root, profile, cache }: BuildPlanOptions): PlannedStep[] {
  const cacheRoot = cache?.enabled === false ? undefined : cacheDir()
  const env = { ...process.env, ...profile.env, CI: "1" }
  const apk = profile.android?.buildType === "apk"
  const task = profile.android?.gradleTask ?? (apk ? ":app:assembleRelease" : ":app:bundleRelease")
  const gradle = join(root, process.platform === "win32" ? "gradlew.bat" : "gradlew")
  return [
    {
      name: "Gradle",
      cwd: root,
      argv: [gradle, task, "--console=plain", ...(cacheRoot ? ["--build-cache"] : [])],
      timeoutMs: 90 * 60_000,
      artifactGlob: join(root, "app", "build", "outputs", apk ? "apk/release/*.apk" : "bundle/release/*.aab"),
      env: cacheRoot ? { ...env, GRADLE_USER_HOME: join(cacheRoot, "gradle") } : env,
      ...(cacheRoot && { cacheKind: "gradle" }),
    },
  ]
}
