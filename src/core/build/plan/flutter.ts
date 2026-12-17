import { join } from "node:path"
import { type BuildPlanOptions, buildDirectory, type PlannedStep } from "../plan"

export function planFlutter({ root, os, profile, project, buildId }: BuildPlanOptions): PlannedStep[] {
  const env = { ...process.env, ...profile.env, CI: "1" }
  const common = { cwd: root, env, timeoutMs: 90 * 60_000 }
  const number = profile.autoIncrement
    ? [
        "--build-number",
        String((os === "android" ? (project.androidVersionCode ?? project.buildNumber) : project.buildNumber) + 1),
      ]
    : []
  if (os === "android") {
    const apk = profile.android?.buildType === "apk"
    return [
      {
        ...common,
        name: "Flutter",
        argv: ["flutter", "build", apk ? "apk" : "appbundle", "--release", ...number],
        artifactGlob: join(root, "build", "app", "outputs", apk ? "flutter-apk/*.apk" : "bundle/release/*.aab"),
      },
    ]
  }
  if (profile.ios?.simulator || profile.distribution === "simulator") {
    return [
      {
        ...common,
        name: "Build",
        argv: ["flutter", "build", "ios", "--simulator", "--debug", ...number],
        artifactGlob: join(root, "build", "ios", "iphonesimulator", "*.app"),
      },
    ]
  }
  return [
    {
      ...common,
      name: "Flutter",
      argv: [
        "flutter",
        "build",
        "ipa",
        "--release",
        "--export-options-plist",
        join(buildDirectory(root, os, buildId ?? "{id}"), "ExportOptions.plist"),
        ...number,
      ],
      artifactGlob: join(root, "build", "ios", "ipa", "*.ipa"),
    },
  ]
}
