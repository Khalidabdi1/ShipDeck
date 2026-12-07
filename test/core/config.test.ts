import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readConfig, resolveProfile, ShipdeckConfigSchema, writeConfig } from "../../src/core/config"

test("validates configuration and round-trips a formatted file", async () => {
  const root = mkdtempSync(join(tmpdir(), "shipdeck-"))
  try {
    const config = ShipdeckConfigSchema.parse({
      profiles: { preview: { android: { buildType: "apk" } } },
      runners: [],
      updates: { storage: { type: "folder", path: "./updates" }, url: "https://updates.example.com" },
    })
    await writeConfig(root, config)
    expect(await Bun.file(join(root, "shipdeck.json")).text()).toBe(`${JSON.stringify(config, null, 2)}\n`)
    expect(await readConfig(root)).toEqual(config)
    expect(resolveProfile(config, "preview")).toEqual({
      distribution: "internal",
      runner: "local",
      android: { buildType: "apk" },
    })
    expect(
      ShipdeckConfigSchema.safeParse({ profiles: { preview: { distribution: "adhoc" } }, runners: [] }).success,
    ).toBe(false)
    expect(
      ShipdeckConfigSchema.safeParse({ profiles: {}, runners: [{ id: "test", host: "test", os: "windows" }] }).success,
    ).toBe(false)
    expect(
      ShipdeckConfigSchema.safeParse({
        profiles: {},
        runners: [],
        updates: { storage: { type: "s3" }, url: "https://updates.example.com" },
      }).success,
    ).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("merges multi-level profile inheritance with child overrides", () => {
  const config = ShipdeckConfigSchema.parse({
    profiles: {
      base: {
        distribution: "store",
        runner: "mac",
        env: { SHARED: "base", BASE: "yes" },
        ios: { scheme: "App" },
        android: { buildType: "aab", gradleTask: ":app:custom" },
      },
      middle: { extends: "base", env: { MIDDLE: "yes" }, channel: "stable" },
      child: {
        extends: "middle",
        env: { SHARED: "child" },
        ios: { configuration: "Debug" },
        android: { buildType: "apk" },
      },
    },
    runners: [],
  })
  expect(resolveProfile(config, "child")).toEqual({
    distribution: "store",
    runner: "mac",
    env: { SHARED: "child", BASE: "yes", MIDDLE: "yes" },
    channel: "stable",
    ios: { scheme: "App", configuration: "Debug" },
    android: { buildType: "apk", gradleTask: ":app:custom" },
  })
})

test("reports unknown profiles and the full inheritance cycle", () => {
  const config = ShipdeckConfigSchema.parse({
    profiles: { a: { extends: "b" }, b: { extends: "a" }, test: { extends: "missing" } },
    runners: [],
  })
  expect(() => resolveProfile(config, "a")).toThrow("Profile inheritance cycle: a -> b -> a")
  expect(() => resolveProfile(config, "test")).toThrow('Unknown profile "missing" (extended by test)')
  expect(() => resolveProfile(config, "constructor")).toThrow('Unknown profile "constructor"')
})
