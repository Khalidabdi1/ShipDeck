import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { ShipdeckConfigSchema } from "../../../src/core/config"
import { detectFramework } from "../../../src/core/frameworks/detect"
import { findProjectRoot, readProject } from "../../../src/core/project"

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "shipdeck-framework-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function file(name: string, contents = "") {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

test("detects and reads Expo with a dependency and config while keeping legacy static discovery", async () => {
  file("package.json", '{"devDependencies":{"expo":"~54.0.0"}}')
  file("app.config.ts")
  expect(detectFramework(root)).toBe("expo")
  expect(await readProject(root, () => ({ name: "Expo demo", version: "2.0" }))).toMatchObject({
    framework: "expo",
    name: "Expo demo",
    sdk: "54",
    version: "2.0",
    buildNumber: 1,
  })
  file("package.json", "{}")
  expect(detectFramework(root)).toBeUndefined()
  file("app.json", '{"expo":{"name":"Legacy app"}}')
  expect(findProjectRoot(join(root, "src"))).toBe(root)
})

test("Exact takes precedence over Expo and an explicit override wins over both", async () => {
  file("app.json", '{"name":"Exact demo","id":"org.demo.exact","version":"2.1","build":"19"}')
  file("app.contract")
  file("package.json", '{"dependencies":{"expo":"54"}}')
  expect(detectFramework(root)).toBe("exact")
  expect(await readProject(root)).toMatchObject({
    framework: "exact",
    name: "Exact demo",
    bundleId: "org.demo.exact",
    iosBundleId: "org.demo.exact",
    androidPackage: "org.demo.exact",
    sdk: "exact",
    version: "2.1",
    buildNumber: 19,
    androidVersionCode: 19,
  })
  file("shipdeck.json", '{"framework":"expo","profiles":{},"runners":[]}')
  expect(ShipdeckConfigSchema.parse(await Bun.file(join(root, "shipdeck.json")).json()).framework).toBe("expo")
  expect(detectFramework(root)).toBe("expo")
  const nested = join(root, "nested")
  file("nested/shipdeck.json", '{"framework":"kotlin"}')
  expect(findProjectRoot(join(nested, "src"))).toBe(nested)
  expect(detectFramework(nested)).toBe("kotlin")
  file("nested/shipdeck.json", '{"framework":"unknown"}')
  expect(findProjectRoot(join(nested, "src"))).toBe(root)
})

test("recognizes Flutter SDK dependencies and reads both platform identifiers", async () => {
  file(
    "pubspec.yaml",
    "name: demo\nversion: '1.2.3+45' # release\ndev_dependencies:\n  flutter:\n    sdk: flutter\nflutter:\n  uses-material-design: true",
  )
  expect(detectFramework(root)).toBeUndefined()
  file("pubspec.yaml", "name: demo\nversion: '1.2.3+45' # release\ndependencies:\n  flutter:\n    sdk: flutter\n")
  file(
    "ios/Runner.xcodeproj/project.pbxproj",
    `
      buildSettings = { PRODUCT_BUNDLE_IDENTIFIER = org.demo.RunnerTests; };
      buildSettings = { PRODUCT_BUNDLE_IDENTIFIER = "org.demo.ios"; };
  `,
  )
  file("android/app/build.gradle.kts", 'android { defaultConfig { applicationId = "org.demo.android" } }')
  expect(detectFramework(root)).toBe("flutter")
  expect(await readProject(root)).toMatchObject({
    framework: "flutter",
    name: "demo",
    version: "1.2.3",
    buildNumber: 45,
    androidVersionCode: 45,
    iosBundleId: "org.demo.ios",
    androidPackage: "org.demo.android",
  })
})

test("reads Swift app-target settings from the project referenced by a workspace", async () => {
  file("Package.swift", "import PackageDescription")
  expect(detectFramework(root)).toBeUndefined()
  file(
    "Demo.xcworkspace/contents.xcworkspacedata",
    '<Workspace><FileRef location="group:Sources/Demo.xcodeproj"/></Workspace>',
  )
  const id = (number: number) => String(number).padStart(24, "0")
  file(
    "Sources/Demo.xcodeproj/project.pbxproj",
    `
/* Begin PBXNativeTarget section */
    ${id(1)} /* Demo */ = {
      isa = PBXNativeTarget;
      buildConfigurationList = ${id(2)};
      productType = "com.apple.product-type.application";
    };
/* End PBXNativeTarget section */
    ${id(3)} /* Debug */ = {
      isa = XCBuildConfiguration;
      buildSettings = {
        PRODUCT_BUNDLE_IDENTIFIER = org.demo.framework;
        CURRENT_PROJECT_VERSION = 8;
      };
    };
    ${id(4)} /* Debug */ = {
      isa = XCBuildConfiguration;
      buildSettings = {
        PRODUCT_BUNDLE_IDENTIFIER = "org.demo.swift";
        MARKETING_VERSION = 2.3.4;
        CURRENT_PROJECT_VERSION = "23";
      };
    };
    ${id(2)} /* Build configuration list for PBXNativeTarget */ = {
      isa = XCConfigurationList;
      buildConfigurations = (
        ${id(4)} /* Debug */,
      );
    };
  `,
  )
  expect(detectFramework(root)).toBe("swift")
  expect(await readProject(root)).toMatchObject({
    framework: "swift",
    name: "Demo",
    bundleId: "org.demo.swift",
    iosBundleId: "org.demo.swift",
    version: "2.3.4",
    buildNumber: 23,
    sdk: "",
  })
  file("package.json", "{}")
  expect(detectFramework(root)).toBeUndefined()
})

test.each(["", ".kts"])("reads Kotlin Gradle projects (%s) and excludes React Native", async (suffix) => {
  file(`settings.gradle${suffix}`, 'rootProject.name = "Gradle demo"')
  const android = suffix
    ? 'applicationId = "org.demo.kotlin"\nversionName = "1.3.0"\nversionCode = 3'
    : "applicationId 'org.demo.kotlin'\nversionName '1.3.0'\nversionCode 3"
  file(`app/build.gradle${suffix}`, `android { defaultConfig {\n${android}\n} }`)
  expect(detectFramework(root)).toBe("kotlin")
  expect(await readProject(root)).toMatchObject({
    framework: "kotlin",
    name: "Gradle demo",
    androidPackage: "org.demo.kotlin",
    version: "1.3.0",
    buildNumber: 3,
    androidVersionCode: 3,
  })
  file("package.json", '{"dependencies":{"react-native":"0.81"}}')
  expect(detectFramework(root)).toBeUndefined()
})
