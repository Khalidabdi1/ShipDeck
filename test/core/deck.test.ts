import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defaultConfig, writeConfig } from "../../src/core/config"
import { loadDeck } from "../../src/core/deck"
import { findProjectRoot } from "../../src/core/project"
import { openStore } from "../../src/core/store"

test("assembles a deck from the nearest project root, config, and stored data", async () => {
  const root = mkdtempSync(join(tmpdir(), "shipdeck-"))
  const store = openStore(":memory:")
  try {
    const cwd = join(root, "src", "nested")
    mkdirSync(cwd, { recursive: true })
    await Bun.write(
      join(root, "app.json"),
      JSON.stringify({
        expo: { name: "Test App", slug: "test-app", android: { package: "com.example.test", versionCode: 3 } },
      }),
    )
    await Bun.write(join(root, "package.json"), JSON.stringify({ dependencies: { expo: "^54.0.0" } }))
    await Bun.write(join(root, "src", "package.json"), "{}")
    expect(findProjectRoot(cwd)).toBe(root)

    const build = store.insertBuild({
      os: "android",
      profile: "preview",
      version: "1.2.3",
      buildNumber: 3,
      state: "running",
      runner: "local",
      by: { kind: "human", name: "Tester" },
      commit: "abcd",
      branch: "main",
      createdAt: 100,
      steps: [],
    })
    store.appendLog(build.id, "out", "Build started")
    const defaults = await loadDeck({
      cwd,
      store,
      now: 200,
      readAppConfig(foundRoot) {
        expect(foundRoot).toBe(root)
        throw new Error("Simulate Expo command failure")
      },
    })
    expect(defaults.project).toMatchObject({ name: "Test App", root, sdk: "54", buildNumber: 3 })
    expect(defaults.profiles).toEqual(Object.keys(defaultConfig().profiles))
    expect(defaults.config.every(({ source }) => source === "default")).toBe(true)
    expect(defaults.runners[0]).toMatchObject({ id: "local", kind: "local", online: true, busy: 1 })
    expect(defaults.builds).toEqual([build])
    expect(defaults.logs[build.id]?.[0]).toMatchObject({ n: 1, stream: "out", text: "Build started" })
    expect(defaults.now).toBe(200)

    await writeConfig(root, {
      profiles: { base: { env: { SHARED: "base" } }, preview: { extends: "base", env: { ONLY_PREVIEW: "yes" } } },
      runners: [{ id: "remote", host: "builder@example.com", os: "linux" }],
      cache: { enabled: false },
    })
    const deck = await loadDeck({ cwd, store, readAppConfig: () => ({ name: "Dynamic App" }) })
    expect(deck.project.name).toBe("Dynamic App")
    expect(deck.profiles).toEqual(["base", "preview"])
    expect(deck.runners[1]).toMatchObject({
      id: "remote",
      kind: "ssh",
      host: "builder@example.com",
      os: "linux",
      online: false,
      busy: 0,
    })
    expect(deck.config).toContainEqual({ key: "runners.0.host", value: "builder@example.com", source: "shipdeck.json" })
    expect(deck.config).toContainEqual({ key: "cache.enabled", value: "false", source: "shipdeck.json" })
    expect(deck.env).toEqual([
      { name: "ONLY_PREVIEW", values: { base: null, preview: "yes" }, secret: false, used: "build" },
      { name: "SHARED", values: { base: "base", preview: "base" }, secret: false, used: "build" },
    ])
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})
