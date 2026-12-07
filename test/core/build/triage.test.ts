import { describe, expect, test } from "bun:test"
import { RULES, triage } from "../../../src/core/build/triage"

const frame12 = [
  "> Task :app:compileReleaseKotlin",
  "w: Language version 1.9 is deprecated",
  "e: Unsupported class file major version 65",
  "FAILURE: Build failed with an exception.",
]

describe("triage", () => {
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
