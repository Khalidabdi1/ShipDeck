import { describe, expect, test } from "bun:test"
import { RULES, triage } from "../../../src/core/build/triage"

const frame12 = [
  "> Task :app:compileReleaseKotlin",
  "w: Language version 1.9 is deprecated",
  "e: Unsupported class file major version 65",
  "FAILURE: Build failed with an exception.",
]

describe("triage", () => {
  test("explains a Swift concurrency error inside a package (Expo SDK 58 with Xcode 26.2)", () => {
    const t = triage(
      [
        "CompileSwift normal arm64",
        "/tmp/app/node_modules/expo-modules-jsi/apple/Sources/ExpoModulesJSI/Runtime/Values/JavaScriptObject.swift:946:36: error: sending 'slot' risks causing data races",
        "** BUILD FAILED **",
      ],
      { os: "ios", runner: "local", toolchain: { xcode: "26.2" } },
    )
    expect(t?.summary).toBe("Newer Xcode needed")
    expect(t?.title).toBe("Swift compile failed in expo-modules-jsi: it needs a newer Swift compiler")
    expect(t?.cause).toContain("local has Xcode 26.2")
    expect(t?.logLine).toBe(2)
  })

  test("explains the JDK mismatch from Doop frame 12", () => {
    const t = triage(
      frame12,
      {
        os: "android",
        runner: "linux-01",
        toolchain: { jdk: "21", jdkVendor: "Temurin" },
        passedWith: [
          { id: 41, jdk: "17" },
          { id: 37, jdk: "17" },
        ],
      },
      4809,
    )
    expect(t?.summary).toBe("JDK 17 needed")
    expect(t?.title).toBe("Kotlin compile failed: Android Gradle Plugin 8.9 needs JDK 17")
    expect(t?.cause).toBe("linux-01 is on JDK 21 (Temurin). Builds #41 and #37 used JDK 17 and passed.")
    expect(t?.logLine).toBe(4811)
    expect(t?.logTotal).toBe(4812)
    expect(t?.autoFix?.command).toBe("shipdeck runners set linux-01 --jdk 17")
  })

  test("ignores rules for the other platform", () => {
    const t = triage(["error: Unsupported class file major version 65"], { os: "ios", runner: "local" })
    expect(t?.summary).toBe("build failed")
  })

  test("recognises an iOS signing failure", () => {
    const t = triage(["error: No profiles for 'com.harbor.app' were found"], { os: "ios", runner: "local" })
    expect(t?.title).toBe("Signing failed: no provisioning profile for com.harbor.app")
  })

  test("falls back to the first error-looking line", () => {
    const t = triage(["ok", "** ARCHIVE FAILED **", "later"], { os: "ios", runner: "local" })
    expect(t?.logLine).toBe(2)
    expect(t?.title).toBe("ARCHIVE FAILED")
  })

  test("returns nothing for a clean log", () => {
    expect(triage(["all good"], { os: "android", runner: "local" })).toBeUndefined()
  })

  test("rule ids are unique", () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length)
  })
})
