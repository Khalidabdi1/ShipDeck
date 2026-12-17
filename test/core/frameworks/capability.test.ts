import { expect, test } from "bun:test"
import { canBuild, frameworkChecks } from "../../../src/core/frameworks/capability"
import type { Runner } from "../../../src/core/model"
import { runnerBlocker } from "../../../src/tui/screens/newBuildState"

const mac: Runner = {
  id: "local",
  kind: "local",
  os: "macos",
  osVersion: "15.4",
  cores: 12,
  xcode: "26.2",
  cocoapods: "1.16",
  node: "22.12",
  online: true,
  busy: 0,
}
const linux: Runner = {
  id: "linux-01",
  kind: "ssh",
  os: "linux",
  osVersion: "Ubuntu 24.04",
  cores: 16,
  node: "22.12",
  jdk: "21",
  androidSdk: "36",
  flutter: "3.38.4",
  online: true,
  busy: 0,
}
const december = new Date("2026-12-17")

test("a Mac without exact, flutter or Android lists them the way Doop frame 26 does", () => {
  expect(canBuild(mac, december)).toEqual([
    { framework: "expo", muted: false },
    { framework: "swift", muted: false },
    { framework: "exact", muted: true },
    { framework: "flutter", muted: true },
  ])
  expect(frameworkChecks(mac, december)).toEqual([
    { framework: "expo", ok: true, label: "Node 22.12 · Xcode 26.2 · CocoaPods 1.16" },
    { framework: "swift", ok: true, label: "Xcode 26.2", note: "! App Store needs Xcode 27 from Apr 2027", warn: true },
    { framework: "exact", ok: false, label: "exact not found", note: "get it: github.com/expo/exact" },
    { framework: "flutter", ok: false, label: "flutter not found", note: "get it: docs.flutter.dev/install" },
    {
      framework: "kotlin",
      ok: false,
      label: "no JDK 17 · no Android SDK",
      note: "project ./gradlew is used when present",
    },
  ])
})

test("a Linux runner builds the Android frameworks and never Swift", () => {
  expect(canBuild(linux, december).map((b) => b.framework)).toEqual(["expo", "kotlin", "flutter"])
  expect(runnerBlocker(linux, "swift")).toBe("no Xcode")
  expect(runnerBlocker(linux, "exact")).toBe("exact not found")
  expect(runnerBlocker(linux, "flutter")).toBeUndefined()
  expect(runnerBlocker(mac, "kotlin")).toBe("no Android SDK")
})

test("an old Xcode is flagged as failing today, not as an upcoming rule", () => {
  const swift = frameworkChecks({ ...mac, xcode: "16.4" }, december).find((c) => c.framework === "swift")
  expect(swift).toMatchObject({ ok: true, warn: true })
  expect(swift?.note).toContain("require Xcode 26+")
})
