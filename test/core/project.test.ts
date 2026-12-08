import { expect, test } from "bun:test"
import { projectFromConfig } from "../../src/core/project"

test("reads Expo iOS project metadata and derives the SDK from the package dependency", () => {
  expect(
    projectFromConfig(
      "/home/test/code/checkout",
      {
        expo: {
          name: "Harbor",
          slug: "harbor-app",
          version: "1.2.3",
          sdkVersion: "53.0.0",
          ios: { bundleIdentifier: "com.example.harbor", buildNumber: "42" },
          android: { package: "com.example.harbor.android", versionCode: 17 },
        },
      },
      { dependencies: { expo: "~54.0.2" } },
      "/home/test",
    ),
  ).toEqual({
    name: "Harbor",
    root: "/home/test/code/checkout",
    displayPath: "~/code/harbor-app",
    bundleId: "com.example.harbor",
    iosBundleId: "com.example.harbor",
    androidPackage: "com.example.harbor.android",
    androidVersionCode: 17,
    sdk: "54",
    version: "1.2.3",
    buildNumber: 42,
  })
})

test("uses Android metadata, the config SDK, and the home display path", () => {
  const app = {
    slug: "harbor",
    sdkVersion: "54.0.0",
    ios: { buildNumber: "invalid" },
    android: { package: "com.example.harbor", versionCode: 17 },
  }
  expect(projectFromConfig("/home/test", app, { version: "1.0.0" }, "/home/test")).toEqual({
    name: "harbor",
    root: "/home/test",
    displayPath: "~",
    bundleId: "com.example.harbor",
    androidPackage: "com.example.harbor",
    androidVersionCode: 17,
    sdk: "54.0.0",
    version: "1.0.0",
    buildNumber: 17,
  })
  expect(projectFromConfig("/home/testing", {}, {}, "/home/test")).toMatchObject({
    displayPath: "/home/testing",
    buildNumber: 1,
  })
})
