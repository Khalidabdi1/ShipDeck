import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { derivedDataPath } from "../../../src/core/build/cache"
import { planBuild } from "../../../src/core/build/plan"
import { startBuild, startBuildAll } from "../../../src/core/build/run"
import type { SigningSpawn } from "../../../src/core/credentials/command"
import type { Project, Runner } from "../../../src/core/model"
import { readProject } from "../../../src/core/project"
import { openStore } from "../../../src/core/store"

import { fileKeyStore, openVault, type Vault } from "../../../src/core/vault"
import { distributionCertificate } from "../../support/signing"

const profileUuid = "b3db06c2-8a6e-46ef-91df-2d58a3362f29"
const signingSpawn: SigningSpawn = (argv) => {
  const stdout = argv[0] === "plutil" ? (argv[2] === "UUID" ? profileUuid : "TESTTEAM") : ""
  return exited(0, output(stdout))
}
let vault: Vault
let root: string
let store: ReturnType<typeof openStore>
let previousCacheDir: string | undefined
const runner: Runner = { id: "local", kind: "local", os: "macos", osVersion: "", cores: 1, online: true, busy: 0 }
const expo = process.platform === "win32" ? "expo.cmd" : "expo"
const gradlew = process.platform === "win32" ? "gradlew.bat" : "gradlew"

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "shipdeck-local-build-")))
  previousCacheDir = process.env.SHIPDECK_CACHE_DIR
  process.env.SHIPDECK_CACHE_DIR = join(root, "cache")
  const java = join(root, "jdk", "bin", "java")
  file(java, `#!/bin/sh\necho 'openjdk version "17.0.9"' >&2\n`, 0o700)
  mkdirSync(join(root, "sdk", "platforms", "android-35"), { recursive: true })
  store = openStore(":memory:")
  const dir = join(root, "vault")
  vault = await openVault(dir, fileKeyStore(dir))
})

afterEach(() => {
  store.close()
  if (previousCacheDir === undefined) delete process.env.SHIPDECK_CACHE_DIR
  else process.env.SHIPDECK_CACHE_DIR = previousCacheDir
  rmSync(root, { recursive: true, force: true })
})

function file(path: string, text = "", mode?: number) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, { mode })
}

function options() {
  const project: Project = {
    name: "Harbor App",
    root,
    displayPath: root,
    bundleId: "app.harbor",
    sdk: "54",
    version: "2",
    buildNumber: 10,
  }
  return {
    root,
    project,
    store,
    runner,
    by: { kind: "human", name: "you" } as const,
    profileName: "production",
    profile: {
      distribution: "store",
      runner: "local",
      env: { JAVA_HOME: join(root, "jdk"), ANDROID_HOME: join(root, "sdk"), ANDROID_SDK_ROOT: join(root, "sdk") },
    } as const,
    buildId: 7,
  }
}

test.each([
  ["bun.lock", ["bun", "install"]],
  ["bun.lockb", ["bun", "install"]],
  ["pnpm-lock.yaml", ["pnpm", "install", "--frozen-lockfile"]],
  ["yarn.lock", ["yarn", "install", "--frozen-lockfile"]],
  ["package-lock.json", ["npm", "ci"]],
])("plans dependency installation from %s before prebuild", (lock, argv) => {
  file(join(root, lock))
  const planned = planBuild({ ...options(), os: "android" })
  expect(planned.map((step) => step.name)).toEqual(["Install dependencies", "Prebuild", "Gradle"])
  expect(planned[0]).toMatchObject({ argv, timeoutMs: 15 * 60_000, cwd: root })
  expect(planned[1]).toMatchObject({
    argv: [join(root, "node_modules", ".bin", expo), "prebuild", "--platform", "android", "--no-install"],
    timeoutMs: 10 * 60_000,
  })
})

test("plans simulator and archive/export commands and checks for Podfile", () => {
  file(join(root, "node_modules", ".bin", expo))
  mkdirSync(join(root, "ios", "Harbor App.xcworkspace"), { recursive: true })
  const base = options()
  const dir = join(root, ".shipdeck", "build", "ios-7")
  const cache = join(root, "cache")
  const simulatorData = derivedDataPath(cache, root, "Harbor App", "Release", "iphonesimulator")
  const simulator = planBuild({
    ...base,
    os: "ios",
    profile: {
      ...base.profile,
      distribution: "simulator",
      autoIncrement: true,
      env: { CI: "0", SHIPDECK_TEST_FLAG: "enabled" },
    },
  })
  expect(simulator).toHaveLength(1)
  expect(simulator[0]).toMatchObject({
    name: "Build",
    env: { CI: "1", SHIPDECK_TEST_FLAG: "enabled" },
    argv: [
      "xcodebuild",
      "-workspace",
      join(root, "ios", "Harbor App.xcworkspace"),
      "-scheme",
      "Harbor App",
      "-configuration",
      "Release",
      "CURRENT_PROJECT_VERSION=11",
      "-sdk",
      "iphonesimulator",
      "-derivedDataPath",
      simulatorData,
      "build",
    ],
    timeoutMs: 90 * 60_000,
    artifactGlob: join(simulatorData, "Build", "Products", "Release-iphonesimulator", "*.app"),
  })
  file(join(root, "ios", "Podfile"))
  const device = planBuild({ ...base, os: "ios", profile: { ...base.profile, ios: { scheme: "HarborRelease" } } })
  expect(device.map(({ name }) => name)).toEqual(["Pods", "Archive", "Export"])
  expect(device[0]).toMatchObject({ cwd: join(root, "ios"), argv: ["pod", "install"], timeoutMs: 20 * 60_000 })
  expect(device[1]?.argv).toEqual([
    "xcodebuild",
    "-workspace",
    join(root, "ios", "Harbor App.xcworkspace"),
    "-scheme",
    "HarborRelease",
    "-configuration",
    "Release",
    "-destination",
    "generic/platform=iOS",
    "-derivedDataPath",
    derivedDataPath(cache, root, "HarborRelease", "Release", "iphoneos"),
    "-archivePath",
    join(dir, "App.xcarchive"),
    "archive",
    "-allowProvisioningUpdates",
  ])
  expect(device[2]).toMatchObject({
    argv: [
      "xcodebuild",
      "-exportArchive",
      "-archivePath",
      join(dir, "App.xcarchive"),
      "-exportPath",
      join(dir, "export"),
      "-exportOptionsPlist",
      join(dir, "ExportOptions.plist"),
      "-allowProvisioningUpdates",
    ],
    artifactGlob: join(dir, "export", "*.ipa"),
  })
})

test.each([
  ["aab", ":app:bundleRelease", "bundle/release/*.aab", undefined],
  ["apk", ":app:assembleRelease", "apk/release/*.apk", undefined],
  ["apk", ":app:assembleCustom", "apk/release/*.apk", ":app:assembleCustom"],
] as const)("plans Android %s with task %s", (buildType, task, pattern, gradleTask) => {
  file(join(root, "node_modules", ".bin", expo))
  mkdirSync(join(root, "android"))
  const base = options()
  const planned = planBuild({
    ...base,
    os: "android",
    profile: { ...base.profile, android: { buildType, gradleTask } },
  })
  expect(planned).toHaveLength(1)
  expect(planned[0]).toMatchObject({
    name: "Gradle",
    cwd: join(root, "android"),
    argv: [join(root, "android", gradlew), task, "--console=plain", "--build-cache"],
    env: { GRADLE_USER_HOME: join(root, "cache", "gradle") },
    artifactGlob: join(root, "android", "app", "build", "outputs", pattern),
    timeoutMs: 90 * 60_000,
  })
})

function output(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
      controller.close()
    },
  })
}

function exited(code = 0, stdout = output(), stderr = output()) {
  return { stdout, stderr, exited: Promise.resolve(code), kill() {} }
}

async function androidCredentials() {
  await vault.put(
    "android-signing",
    "keystore",
    JSON.stringify({
      bytes: Buffer.from("fixture keystore").toString("base64"),
      alias: "release",
      storePassword: "fixture-store-password",
      keyPassword: "fixture-key-password",
    }),
    { kind: "keystore" },
  )
}

async function iosCredentials(type = "IOS_APP_STORE") {
  await vault.put(
    "ios-signing",
    type,
    JSON.stringify({
      p12: Buffer.from("fixture p12").toString("base64"),
      profile: Buffer.from("fixture profile").toString("base64"),
      password: "fixture-signing-password",
      certificate: distributionCertificate,
    }),
    { kind: "ios-signing", info: { bundleId: "app.harbor", profileType: type, teamId: "TESTTEAM" } },
  )
}

test.each(["ios", "android"] as const)("%s signing fails fast and prints the setup command", async (os) => {
  const result = await startBuild({
    ...options(),
    os,
    vault,
    spawn() {
      throw new Error("Build spawned before checking credentials")
    },
  }).done
  expect(result.triage).toMatchObject({
    summary: "Signing missing",
    fix: expect.stringContaining(
      os === "ios"
        ? "shipdeck credentials ios generate --bundle-id app.harbor"
        : "shipdeck credentials android import --keystore <path> --alias <alias>",
    ),
  })
})

test("builds an Android artifact, streams redacted lines, and restores the native versionCode", async () => {
  file(join(root, "node_modules", ".bin", expo))
  await androidCredentials()
  let staged = ""
  const script = join(root, "android", "app", "build.gradle")
  const config = join(root, "app.json")
  file(config, '{"expo":{"android":{"versionCode":10}}}')
  file(script, "defaultConfig {\n    versionCode 10\n}\n")
  const base = options()
  const handle = startBuild({
    ...base,
    os: "android",
    vault,
    profile: { ...base.profile, autoIncrement: true, env: { ...base.profile.env, STAGE: "production" } },
    secrets: { TEST_SECRET: "test-secret-value" },
    spawn(argv, opts) {
      const wrapper = argv.indexOf(join(root, "android", gradlew))
      expect(argv.slice(wrapper + 1)).toEqual([
        ":app:bundleRelease",
        "--console=plain",
        "--build-cache",
        "--no-configuration-cache",
      ])
      staged = opts.env?.["ORG_GRADLE_PROJECT_android.injected.signing.store.file"] ?? ""
      expect(readFileSync(staged, "utf8")).toBe("fixture keystore")
      expect(opts.env?.["ORG_GRADLE_PROJECT_android.injected.signing.key.alias"]).toBe("release")
      expect(opts).toMatchObject({
        stdin: "ignore",
        timeout: 90 * 60_000,
        env: {
          CI: "1",
          STAGE: "production",
          TEST_SECRET: "test-secret-value",
          "ORG_GRADLE_PROJECT_android.injected.signing.store.password": "fixture-store-password",
          "ORG_GRADLE_PROJECT_android.injected.signing.key.password": "fixture-key-password",
        },
      })
      expect(readFileSync(script, "utf8")).toContain("versionCode 11")
      file(join(root, "android", "app", "build", "outputs", "bundle", "release", "harbor.aab"), "bundle")
      return exited(
        0,
        output("line one\r\ntest-secret-", "value\nfixture-store-password\nfixture-key-password\nunfinished"),
        output("warning\n"),
      )
    },
  })
  expect(handle.build).toMatchObject({
    state: "running",
    buildNumber: 11,
    steps: [{ name: "Gradle", state: "queued" }],
  })
  const build = await handle.done
  expect(build).toMatchObject({
    state: "ok",
    progress: 100,
    finishedAt: expect.any(Number),
    steps: [{ state: "ok", durationMs: expect.any(Number) }],
  })
  expect(existsSync(staged)).toBe(false)
  expect(readFileSync(build.artifact ?? "", "utf8")).toBe("bundle")
  expect(build.artifact).toBe(join(root, ".shipdeck", "build", `android-${build.id}`, "harbor.aab"))
  expect(readFileSync(script, "utf8")).toContain("versionCode 10")
  expect(readFileSync(config, "utf8")).toBe('{"expo":{"android":{"versionCode":10}}}')
  const logs = store.readLog(build.id)
  expect(logs[0]).toMatchObject({
    stream: "step",
    text: expect.stringContaining(`${join(root, "android", gradlew)} :app:bundleRelease --console=plain`),
  })
  expect(logs.filter(({ stream }) => stream === "out").map(({ text }) => text)).toEqual([
    "line one",
    "[redacted]",
    "[redacted]",
    "[redacted]",
    "unfinished",
    "cache 0/1 hit · saved 0.0s",
  ])
  expect(logs.find(({ stream }) => stream === "err")?.text).toBe("warning")
})

test("starts both platforms, shares the install, and resolves the generated workspace after Pods", async () => {
  const base = options()
  await Promise.all([androidCredentials(), iosCredentials()])
  const commands: string[] = []
  const bothNativeStepsStarted = Promise.withResolvers<number>()
  let started = 0
  const handles = startBuildAll({
    ...base,
    vault,
    signingSpawn,
    signingHome: root,
    profile: { ...base.profile, autoIncrement: true },
    spawn(argv, opts) {
      commands.push(argv.join(" "))
      if (argv[0] === "npm") file(join(root, "node_modules", ".bin", expo))
      if (argv[1] === "prebuild") {
        if (argv[3] === "ios") file(join(root, "ios", "Podfile"))
        else file(join(root, "android", "gradlew"))
      }
      if (argv[0] === "pod") mkdirSync(join(opts.cwd, "Generated.xcworkspace"))
      if (argv.includes("archive")) {
        expect(argv).toContain(join(root, "ios", "Generated.xcworkspace"))
        expect(argv).toContain("Generated")
        expect(argv).toContain("CURRENT_PROJECT_VERSION=11")
        expect(argv).toContain("CODE_SIGN_STYLE=Manual")
        expect(argv).toContain("DEVELOPMENT_TEAM=TESTTEAM")
        expect(argv).toContain(`PROVISIONING_PROFILE_SPECIFIER=${profileUuid}`)
        expect(argv.some((arg) => /^CODE_SIGN_IDENTITY=[A-F0-9]{40}$/.test(arg))).toBe(true)
        expect(argv).not.toContain("-allowProvisioningUpdates")
      }
      if (argv.includes("-exportArchive")) {
        const plist = argv[argv.indexOf("-exportOptionsPlist") + 1] ?? ""
        const exportDir = argv[argv.indexOf("-exportPath") + 1] ?? ""
        expect(readFileSync(plist, "utf8")).toContain("<string>app-store-connect</string>")
        expect(readFileSync(plist, "utf8")).toContain("<string>manual</string>")
        expect(readFileSync(plist, "utf8")).toContain(`<key>app.harbor</key><string>${profileUuid}</string>`)
        file(join(exportDir, "Harbor.ipa"), "ipa")
      }
      if (argv.includes(":app:bundleRelease"))
        file(join(opts.cwd, "app", "build", "outputs", "bundle", "release", "harbor.aab"), "aab")
      if (argv.includes("archive") || argv.includes(":app:bundleRelease")) {
        if (++started === 2) bothNativeStepsStarted.resolve(0)
        return { ...exited(), exited: bothNativeStepsStarted.promise }
      }
      return exited()
    },
  })
  const [ios, android] = await Promise.all(handles.map(({ done }) => done))
  expect(ios).toMatchObject({ state: "ok", os: "ios", artifact: expect.stringContaining("Harbor.ipa") })
  expect(android).toMatchObject({ state: "ok", os: "android", artifact: expect.stringContaining("harbor.aab") })
  expect(
    readdirSync(join(root, ".shipdeck", "build", `ios-${handles[0].build.id}`)).some((name) =>
      name.startsWith(".shipdeck-ios-"),
    ),
  ).toBe(false)
  expect(commands.filter((cmd) => cmd === "npm ci")).toHaveLength(1)
  expect(store.readLog(android?.id ?? 0).some(({ text }) => text.includes("no numeric versionCode"))).toBe(true)
})

test("packages a simulator app with ditto", async () => {
  file(join(root, "node_modules", ".bin", expo))
  mkdirSync(join(root, "ios", "HarborApp.xcworkspace"), { recursive: true })
  const base = options()
  const { done } = startBuild({
    ...base,
    os: "ios",
    profile: { ...base.profile, ios: { simulator: true } },
    spawn(argv) {
      if (argv[0] === "xcodebuild") {
        const dd = argv[argv.indexOf("-derivedDataPath") + 1] ?? ""
        mkdirSync(join(dd, "Build", "Products", "Release-iphonesimulator", "Harbor.app"), { recursive: true })
      } else {
        expect(argv.slice(0, 4)).toEqual(["ditto", "-c", "-k", "--keepParent"])
        file(argv[5] ?? "", "zip")
      }
      return exited()
    },
  })
  expect(await done).toMatchObject({ state: "ok", artifact: expect.stringContaining("Harbor.app.zip") })
})

test("triages the last 400 lines with the correct full-log line number", async () => {
  await androidCredentials()
  file(join(root, "node_modules", ".bin", expo))
  mkdirSync(join(root, "android"))
  const { done } = startBuild({
    ...options(),
    os: "android",
    vault,
    spawn: () => exited(1, output("Building\n".repeat(500)), output("SDK location not found\n")),
  })
  const result = await done
  const log = store.readLog(result.id)
  expect(result).toMatchObject({
    state: "failed",
    steps: [{ name: "Gradle", state: "failed" }],
    triage: {
      summary: "Android SDK missing",
      logLine: log.find(({ text }) => text === "SDK location not found")?.n,
      logTotal: log.length,
    },
  })
})

test("cancels a running child and persists the canceled step", async () => {
  await androidCredentials()
  file(join(root, "node_modules", ".bin", expo))
  mkdirSync(join(root, "android"))
  const spawned = Promise.withResolvers<void>()
  const exit = Promise.withResolvers<number>()
  const signals: string[] = []
  let staged = ""
  const handle = startBuild({
    ...options(),
    os: "android",
    vault,
    spawn: (_argv, opts) => {
      staged = opts.env?.["ORG_GRADLE_PROJECT_android.injected.signing.store.file"] ?? ""
      spawned.resolve()
      return {
        stdout: output(),
        stderr: output(),
        exited: exit.promise,
        kill(signal) {
          signals.push(signal)
          exit.resolve(143)
        },
      }
    },
  })
  await spawned.promise
  handle.cancel()
  expect(store.listBuilds()[0]?.state).toBe("canceled")
  expect(await handle.done).toMatchObject({ state: "canceled", steps: [{ state: "canceled" }] })
  expect(signals).toEqual(["SIGTERM"])
  expect(existsSync(staged)).toBe(false)
})

test("cleans up ad-hoc signing when an iOS archive is canceled", async () => {
  file(join(root, "node_modules", ".bin", expo))
  mkdirSync(join(root, "ios", "HarborApp.xcworkspace"), { recursive: true })
  await iosCredentials("IOS_APP_ADHOC")
  const base = options()
  const spawned = Promise.withResolvers<void>()
  const exit = Promise.withResolvers<number>()
  const installed = join(
    root,
    "Library",
    "Developer",
    "Xcode",
    "UserData",
    "Provisioning Profiles",
    `${profileUuid}.mobileprovision`,
  )
  let sawProfile = false
  const handle = startBuild({
    ...base,
    os: "ios",
    profile: { ...base.profile, distribution: "internal" },
    vault,
    signingSpawn,
    signingHome: root,
    spawn(argv) {
      sawProfile = existsSync(installed) && argv.includes(`PROVISIONING_PROFILE_SPECIFIER=${profileUuid}`)
      spawned.resolve()
      return { ...exited(), exited: exit.promise, kill: () => exit.resolve(143) }
    },
  })
  await Promise.race([spawned.promise, handle.done])
  expect(sawProfile).toBe(true)
  handle.cancel()
  expect((await handle.done).state).toBe("canceled")
  expect(existsSync(installed)).toBe(false)
})

test.skipIf(process.platform === "win32")(
  "runs fake Expo prebuild and Gradle through the local Android executor",
  async () => {
    const expoPath = join(root, "node_modules", ".bin", expo)
    const fakeWrapper = join(root, "fake-gradlew")
    file(join(root, "app.json"), '{"expo":{"ios":{"buildNumber":"42"},"android":{"versionCode":10}}}')
    file(join(root, "package.json"), '{"dependencies":{"expo":"~54.0.0"}}')
    file(
      expoPath,
      `#!/bin/sh
set -eu
if [ "$1" = config ]; then
  cat app.json
  exit
fi
test "$*" = 'prebuild --platform android --no-install'
mkdir -p android/app
cat > android/app/build.gradle <<'GRADLE'
defaultConfig {
    versionCode 10
}
GRADLE
cp fake-gradlew android/gradlew
chmod +x android/gradlew
`,
      0o700,
    )
    file(
      fakeWrapper,
      `#!/bin/sh
set -eu
test "$*" = ':app:bundleRelease --console=plain --build-cache --no-configuration-cache'
test "$(cat "$(printenv ORG_GRADLE_PROJECT_android.injected.signing.store.file)")" = 'fixture keystore'
test "$(printenv ORG_GRADLE_PROJECT_android.injected.signing.key.alias)" = 'release'
test "$(printenv ORG_GRADLE_PROJECT_android.injected.signing.key.password)" = 'fixture-key-password'
test "$(printenv ORG_GRADLE_PROJECT_android.injected.signing.store.password)" = 'fixture-store-password'
test "$GRADLE_USER_HOME" = "$(dirname "$PWD")/cache/gradle"
grep -q 'versionCode 11' app/build.gradle
mkdir -p app/build/outputs/bundle/release
printf 'fake AAB' > app/build/outputs/bundle/release/app-release.aab
printenv ORG_GRADLE_PROJECT_android.injected.signing.store.password
echo '> Task :app:compileReleaseKotlin FROM-CACHE'
echo '> Task :app:mergeReleaseResources UP-TO-DATE'
echo '> Task :app:bundleRelease'
`,
      0o700,
    )
    await androidCredentials()
    const base = options()
    const result = await startBuild({
      ...base,
      os: "android",
      project: await readProject(root),
      vault,
      profile: { ...base.profile, autoIncrement: true },
    }).done
    expect(result).toMatchObject({
      state: "ok",
      buildNumber: 11,
      cache: { hits: 1, total: 1, savedMs: 0 },
      steps: [
        { name: "Prebuild", state: "ok" },
        { name: "Gradle", state: "ok" },
      ],
    })
    expect(readFileSync(result.artifact ?? "", "utf8")).toBe("fake AAB")
    expect(result.artifact).toEndWith("/app-release.aab")
    expect(readFileSync(join(root, "android", "app", "build.gradle"), "utf8")).toContain("versionCode 10")
    const logs = store.readLog(result.id).map(({ text }) => text)
    expect(logs).toContain("[redacted]")
    expect(logs.join("\n")).not.toContain("fixture-store-password")
    expect(logs.at(-1)).toBe("cache 1/1 hit · saved 0.0s")
    expect(store.getBuild(result.id)?.cache).toEqual(result.cache)
  },
)

test.each([
  ["jdk", "JDK missing"],
  ["sdk", "Android SDK missing"],
])("fails before Expo prebuild when the %s is missing", async (missing, summary) => {
  rmSync(join(root, missing), { recursive: true })
  const base = options()
  const commands: string[][] = []
  const result = await startBuild({
    ...base,
    os: "android",
    vault,
    profile: { ...base.profile, env: { ...base.profile.env, HOME: root } },
    spawn(argv) {
      commands.push(argv)
      return exited()
    },
  }).done
  expect(commands).toEqual([])
  expect(result).toMatchObject({
    state: "failed",
    triage: { summary },
    steps: [
      { name: "Install dependencies", state: "queued" },
      { name: "Prebuild", state: "queued" },
      { name: "Gradle", state: "failed" },
    ],
  })
})

test("reports savings from the last uncached run and leaves disabled builds untracked", async () => {
  file(join(root, "node_modules", ".bin", expo))
  mkdirSync(join(root, "android"))
  const base = options()
  let clock = 0
  function build(elapsed: number, hit: boolean, enabled = true) {
    return startBuild({
      ...base,
      os: "android",
      cache: { enabled },
      profile: {
        ...base.profile,
        distribution: "simulator",
        env: { ...base.profile.env, GRADLE_USER_HOME: join(root, "custom-gradle") },
      },
      now: () => clock,
      spawn(argv, opts) {
        expect(argv.includes("--build-cache")).toBe(enabled)
        expect(opts.env?.GRADLE_USER_HOME).toBe(enabled ? join(root, "cache", "gradle") : join(root, "custom-gradle"))
        clock += elapsed
        file(join(opts.cwd, "app", "build", "outputs", "bundle", "release", "app-release.aab"))
        return exited(0, output(hit ? "> Task :app:bundleRelease FROM-CACHE\n" : "> Task :app:bundleRelease\n"))
      },
    }).done
  }
  expect(await build(3_000, false)).toMatchObject({ state: "ok", cache: { hits: 0, total: 1, savedMs: 0 } })
  expect(await build(750, true)).toMatchObject({ state: "ok", cache: { hits: 1, total: 1, savedMs: 2_250 } })
  expect(await build(3_500, true)).toMatchObject({ state: "ok", cache: { hits: 1, total: 1, savedMs: 0 } })
  expect(await build(4_000, false)).toMatchObject({ state: "ok", cache: { hits: 0, total: 1, savedMs: 0 } })
  const disabled = await build(6_000, false, false)
  expect(disabled.state).toBe("ok")
  expect(disabled.cache).toBeUndefined()
  expect(store.readLog(disabled.id).some(({ text }) => text.startsWith("cache "))).toBe(false)
  expect(await build(1_000, true)).toMatchObject({ state: "ok", cache: { hits: 1, total: 1, savedMs: 3_000 } })
})

test("restores Pods and reuses derived data without running pod install again", async () => {
  const ios = join(root, "ios")
  const pods = join(ios, "Pods")
  file(join(root, "node_modules", ".bin", expo))
  file(join(ios, "Podfile"), "pod 'Harbor'")
  const base = options()
  const commands: string[] = []
  let clock = 0
  const build = () =>
    startBuild({
      ...base,
      os: "ios",
      profile: { ...base.profile, ios: { simulator: true } },
      now: () => clock,
      spawn(argv) {
        commands.push(argv[0] ?? "")
        if (argv[0] === "pod") {
          clock += 1000
          file(join(ios, "Podfile.lock"), "Harbor 1")
          file(join(pods, "Manifest.lock"), "Harbor 1")
          file(join(pods, "Harbor", "source"), "source")
          mkdirSync(join(ios, "Generated.xcworkspace"))
        }
        if (argv[0] === "xcodebuild") {
          const dd = derivedDataPath(join(root, "cache"), root, "Generated", "Release", "iphonesimulator")
          expect(argv[argv.indexOf("-derivedDataPath") + 1]).toBe(dd)
          clock += existsSync(dd) ? 1000 : 3000
          mkdirSync(join(dd, "Build", "Products", "Release-iphonesimulator", "Harbor.app"), { recursive: true })
        }
        if (argv[0] === "ditto") file(argv[5] ?? "", "zip")
        return exited()
      },
    }).done

  expect(await build()).toMatchObject({ state: "ok", cache: { hits: 0, total: 2, savedMs: 0 } })
  rmSync(pods, { recursive: true })
  expect(await build()).toMatchObject({
    state: "ok",
    steps: [
      { name: "Pods", note: "cached" },
      { name: "Build", state: "ok" },
    ],
    cache: { hits: 2, total: 2, savedMs: 3000 },
  })
  expect(readFileSync(join(pods, "Harbor", "source"), "utf8")).toBe("source")
  expect(commands).toEqual(["pod", "xcodebuild", "ditto", "xcodebuild", "ditto"])
})
