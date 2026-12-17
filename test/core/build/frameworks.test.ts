import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { type BuildPlanOptions, buildDirectory, planBuild } from "../../../src/core/build/plan"
import { startBuild, startBuildAll } from "../../../src/core/build/run"
import { triage } from "../../../src/core/build/triage"
import { preflightToolchain, toolchainFor } from "../../../src/core/frameworks/toolchain"
import { xcodeRequirement } from "../../../src/core/frameworks/xcode"
import type { Framework, Os, Runner } from "../../../src/core/model"
import { planSshBuild } from "../../../src/core/runners/ssh"
import { openStore } from "../../../src/core/store"

let root: string
let store: ReturnType<typeof openStore>
const runner: Runner = { id: "local", kind: "local", os: "macos", osVersion: "", cores: 1, online: true, busy: 0 }
const by = { kind: "human", name: "Fixture" } as const
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "shipdeck-native-plans-")))
  store = openStore(":memory:")
})
afterEach(() => {
  store.close()
  rmSync(root, { recursive: true, force: true })
})

function file(path: string, contents = "", mode?: number) {
  const fullPath = join(root, path)
  mkdirSync(dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, contents, { mode })
}

function options(framework: Framework, os: Os, profile: Partial<BuildPlanOptions["profile"]> = {}): BuildPlanOptions {
  return {
    os,
    root,
    cache: { enabled: false },
    profileName: "production",
    profile: { distribution: "store", runner: "local", ...profile },
    project: {
      framework,
      root,
      displayPath: root,
      name: "Demo",
      bundleId: "org.demo",
      version: "1.0.0",
      sdk: "",
      buildNumber: 3,
    },
  }
}

function fakeAndroidEnv() {
  file("jdk/bin/java", "#!/bin/sh\necho 'openjdk version \"17\"' >&2\n", 0o700)
  mkdirSync(join(root, "sdk", "platforms"), { recursive: true })
  return {
    JAVA_HOME: join(root, "jdk"),
    ANDROID_HOME: join(root, "sdk"),
    PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`,
  }
}

test.each(["android", "ios"] as const)("plans Exact %s with a PATH executable and profile", (os) => {
  file("bin/exact", "#!/bin/sh\nexit 0\n", 0o700)
  const settings = options("exact", os, { env: { PATH: join(root, "bin") } })
  const glob = join(root, ".exact", "build", os, os === "android" ? "*.{apk,aab}" : "*.{ipa,app}")
  expect(planBuild(settings)).toMatchObject([
    {
      cwd: root,
      argv: [join(root, "bin", "exact"), "build", os, "--profile", "app-drop"],
      artifactGlob: glob,
    },
  ])
  settings.profile.exact = { profile: "release" }
  expect(planSshBuild(settings)).toMatchObject([
    {
      argv: ["exact", "build", os, "--profile", "release"],
      artifactGlob: glob,
    },
  ])
})

test.each(["aab", "apk"] as const)("plans Flutter Android %s with an incremented build number", (buildType) => {
  const apk = buildType === "apk"
  expect(planBuild(options("flutter", "android", { android: { buildType }, autoIncrement: true }))).toMatchObject([
    {
      argv: ["flutter", "build", apk ? "apk" : "appbundle", "--release", "--build-number", "4"],
      artifactGlob: join(root, "build/app/outputs", apk ? "flutter-apk/*.apk" : "bundle/release/*.aab"),
    },
  ])
})

test("plans Flutter iOS simulator and store exports", () => {
  expect(planBuild(options("flutter", "ios", { distribution: "simulator" }))).toMatchObject([
    {
      argv: ["flutter", "build", "ios", "--simulator", "--debug"],
      artifactGlob: join(root, "build/ios/iphonesimulator/*.app"),
    },
  ])
  expect(planBuild(options("flutter", "ios", { autoIncrement: true }))).toMatchObject([
    {
      argv: [
        "flutter",
        "build",
        "ipa",
        "--release",
        "--export-options-plist",
        join(buildDirectory(root, "ios", "{id}"), "ExportOptions.plist"),
        "--build-number",
        "4",
      ],
      artifactGlob: join(root, "build/ios/ipa/*.ipa"),
    },
  ])
})

test("plans Swift simulator from a project and uses a workspace for CocoaPods and store builds", () => {
  file("Demo.xcodeproj/project.pbxproj")
  const buildDir = buildDirectory(root, "ios", "{id}")
  expect(planBuild(options("swift", "ios", { distribution: "simulator" }))).toMatchObject([
    {
      argv: [
        "xcodebuild",
        "-project",
        join(root, "Demo.xcodeproj"),
        "-scheme",
        "Demo",
        "-configuration",
        "Release",
        "-sdk",
        "iphonesimulator",
        "-derivedDataPath",
        join(buildDir, "dd"),
        "build",
      ],
      artifactGlob: join(buildDir, "dd/Build/Products/Release-iphonesimulator/*.app"),
    },
  ])
  file("Demo.xcworkspace/contents.xcworkspacedata")
  file("Podfile")
  expect(planBuild(options("swift", "ios", { ios: { scheme: "Store" } }))).toMatchObject([
    { cwd: root, argv: ["pod", "install"] },
    {
      cwd: root,
      argv: [
        "xcodebuild",
        "-workspace",
        join(root, "Demo.xcworkspace"),
        "-scheme",
        "Store",
        "-configuration",
        "Release",
        "-destination",
        "generic/platform=iOS",
        "-archivePath",
        join(buildDir, "App.xcarchive"),
        "archive",
        "-allowProvisioningUpdates",
      ],
    },
    { cwd: root, artifactGlob: join(buildDir, "export/*.ipa") },
  ])
  expect(() => planBuild(options("swift", "android"))).toThrow("Swift does not support Android builds.")
})

test("plans Kotlin from the root wrapper and uses the configured Gradle task", () => {
  expect(planBuild(options("kotlin", "android"))).toMatchObject([
    {
      cwd: root,
      argv: [join(root, "gradlew"), ":app:bundleRelease", "--console=plain"],
      artifactGlob: join(root, "app/build/outputs/bundle/release/*.aab"),
    },
  ])
  expect(
    planBuild(options("kotlin", "android", { android: { buildType: "apk", gradleTask: ":app:assembleDemoRelease" } })),
  ).toMatchObject([
    {
      cwd: root,
      argv: [join(root, "gradlew"), ":app:assembleDemoRelease", "--console=plain"],
      artifactGlob: join(root, "app/build/outputs/apk/release/*.apk"),
    },
  ])
  expect(() => planBuild(options("kotlin", "ios"))).toThrow("Kotlin does not support iOS builds.")
})

test("missing tool fails before the first build command with a toolchain install link", async () => {
  const message =
    "flutter isn't installed. ShipDeck doesn't install toolchains: get it from https://docs.flutter.dev/get-started/install."
  await expect(preflightToolchain("flutter", "ios", root, {}, () => null)).rejects.toThrow(message)
  expect(toolchainFor("exact", "android").map(({ argv }) => argv)).toEqual([
    ["exact", "--version"],
    ["java", "-version"],
    ["sdkmanager", "--version"],
  ])
  const running = startBuild({
    ...options("flutter", "ios"),
    store,
    runner,
    by,
    which: () => null,
    spawn: () => {
      throw new Error("The build must fail at preflight")
    },
  })
  expect((await running.done).state).toBe("failed")
  expect(
    store
      .readLog(running.build.id)
      .map(({ text }) => text)
      .join("\n"),
  ).toContain(message)
})

test("builds Kotlin from its root and restores Kotlin DSL versionCode", async () => {
  file("app/build.gradle.kts", "    versionCode = 3\n")
  file(
    "gradlew",
    `#!/bin/sh
/bin/cat app/build.gradle.kts
/bin/mkdir -p app/build/outputs/bundle/release
echo artifact > app/build/outputs/bundle/release/app.aab
`,
    0o700,
  )
  const [running, ...others] = startBuildAll({
    ...options("kotlin", "android", { env: fakeAndroidEnv(), autoIncrement: true, distribution: "simulator" }),
    store,
    runner,
    by,
  })
  expect(others).toHaveLength(0)
  expect(await running.done).toMatchObject({
    state: "ok",
    buildNumber: 4,
    artifact: expect.stringContaining("app.aab"),
  })
  expect(
    store
      .readLog(running.build.id)
      .map(({ text }) => text)
      .join("\n"),
  ).toContain("versionCode = 4")
  expect(readFileSync(join(root, "app/build.gradle.kts"), "utf8")).toContain("versionCode = 3")
})

test("builds Exact and preserves an AAB from the shared output directory", async () => {
  file(
    "bin/exact",
    `#!/bin/sh
[ "$1 $2 $3 $4" = 'build android --profile app-drop' ] || exit 2
/bin/mkdir -p .exact/build/android
echo fixture > .exact/build/android/demo.aab
`,
    0o700,
  )
  const running = startBuild({ ...options("exact", "android", { env: fakeAndroidEnv() }), store, runner, by })
  const artifact = join(buildDirectory(root, "android", running.build.id), "demo.aab")
  expect(await running.done).toMatchObject({ state: "ok", artifact })
  expect(readFileSync(artifact, "utf8").trim()).toBe("fixture")
})

test("warns about Xcode before Flutter store export and writes the requested plist", async () => {
  file("bin/xcodebuild", "#!/bin/sh\nprintf 'Xcode 26.4\\nBuild version fake\\n'\n", 0o700)
  file(
    "bin/flutter",
    `#!/bin/sh
[ "$1 $2 $3 $4" = 'build ipa --release --export-options-plist' ] || exit 2
/usr/bin/grep -q app-store-connect "$5" || exit 3
/bin/mkdir -p build/ios/ipa
echo fixture > build/ios/ipa/demo.ipa
`,
    0o700,
  )
  const running = startBuild({
    ...options("flutter", "ios", { env: { PATH: join(root, "bin") } }),
    store,
    runner,
    by,
    now: () => Date.parse("2027-04-01T00:00:00Z"),
  })
  expect(await running.done).toMatchObject({ state: "ok", artifact: expect.stringContaining("demo.ipa") })
  const log = store.readLog(running.build.id)
  expect(log[0]?.text).toContain("warning: App Store uploads require Xcode 27+")
})

test("checks the Xcode cutoff and recognizes common toolchain failures", () => {
  expect(xcodeRequirement("Xcode 15.4", new Date("2026-01-10"))).toMatchObject({ ok: false, required: 16 })
  expect(xcodeRequirement("25.3", new Date("2026-04-28"))).toMatchObject({ ok: false, required: 26 })
  expect(xcodeRequirement("26.2", new Date("2026-12-17"))).toMatchObject({
    ok: true,
    required: 26,
    nextWarning: "App Store needs Xcode 27 from April 2027",
  })
  expect(xcodeRequirement("26.4", new Date("2027-04-01"))).toMatchObject({ ok: false, required: 27 })
  expect(xcodeRequirement("Xcode 27.0 beta\nBuild version fake", new Date("2027-04-01"))).toMatchObject({
    ok: true,
    required: 27,
  })
  expect(xcodeRequirement("", new Date("2027-04-01")).ok).toBe(false)
  const context = { runner: "local", os: "android" } as const
  for (const error of [
    "exact: command not found",
    "flutter: command not found",
    "Flutter SDK not found",
    "Gradle task assembleRelease failed",
  ]) {
    expect(triage([error], context)?.logLine).toBe(1)
  }
})
