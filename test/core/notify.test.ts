import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type ShipdeckConfig, ShipdeckConfigSchema } from "../../src/core/config"
import { notify } from "../../src/core/notify"
import { fileKeyStore, openVault } from "../../src/core/vault"

const dirs: string[] = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

test("validates webhook targets and preserves the previous config format", () => {
  const config = { profiles: {}, runners: [] }
  const targets: ShipdeckConfig["notify"] = [
    { url: "vault:slack", kind: "slack", events: ["build.ok"] },
  ] satisfies ShipdeckConfig["notify"]
  expect(ShipdeckConfigSchema.parse({ ...config, notify: targets }).notify).toEqual(targets)
  const legacy: ShipdeckConfig["notify"] = {
    webhook: "vault:old",
    events: ["build.finished"],
  } satisfies ShipdeckConfig["notify"]
  expect(ShipdeckConfigSchema.parse({ ...config, notify: legacy }).notify).toEqual(legacy)
  expect(
    ShipdeckConfigSchema.safeParse({ ...config, notify: [{ url: "vault:bad", events: ["unknown"] }] }).success,
  ).toBe(false)
})

test("posts each webhook format, filters events, and sends only release metadata", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shipdeck-notify-"))
  dirs.push(dir)
  const vault = await openVault(dir, fileKeyStore(dir))
  await vault.put("notify", "slack", "https://example.test/slack/fixture-token", { kind: "webhook" })
  const bodies = new Map<string, unknown>()
  const payload = {
    id: 43,
    os: "ios" as const,
    profile: "production",
    version: "2.4.0",
    buildNumber: 119,
    durationMs: 492_000,
    runner: "local",
    env: { API_KEY: "env-secret" },
    signingKey: "signing-secret",
    log: "log-secret",
  }
  const results = await notify(
    "build.ok",
    payload,
    [
      { url: "vault:slack", kind: "slack" },
      { url: "https://example.test/discord", kind: "discord" },
      { url: "https://example.test/json" },
      { url: "https://example.test/skip", events: ["build.failed"] },
    ],
    async (url, init) => {
      expect(init.method).toBe("POST")
      expect(init.signal).toBeInstanceOf(AbortSignal)
      expect(init.headers).toEqual({ "content-type": "application/json" })
      expect(String(init.body)).not.toContain("secret")
      bodies.set(url, JSON.parse(String(init.body)))
      return new Response(null, { status: 204 })
    },
    vault,
  )

  const text = "✓ Build #43 iOS production 2.4.0 (119) finished in 8m 12s on local"
  expect(bodies.get("https://example.test/slack/fixture-token")).toEqual({ text })
  expect(bodies.get("https://example.test/discord")).toEqual({ content: text, allowed_mentions: { parse: [] } })
  expect(bodies.get("https://example.test/json")).toEqual({
    event: "build.ok",
    text,
    payload: {
      id: 43,
      os: "ios",
      profile: "production",
      version: "2.4.0",
      buildNumber: 119,
      durationMs: 492_000,
      runner: "local",
    },
  })
  expect(bodies.size).toBe(3)
  expect(results).toEqual([
    { index: 0, ok: true, status: 204 },
    { index: 1, ok: true, status: 204 },
    { index: 2, ok: true, status: 204 },
    { index: 3, ok: true, skipped: true },
  ])
  expect(JSON.stringify(results)).not.toContain("fixture-token")
})

test("returns failures without logging URLs, response bodies, or thrown error details", async () => {
  const results = await notify(
    "update.published",
    { channel: "preview", runtimeVersion: "2.4.0" },
    [{ url: "https://example.test/http" }, { url: "https://example.test/network" }, { url: "vault:missing" }],
    async (url, init) => {
      expect(JSON.parse(String(init.body)).text).toBe("✓ Update published to preview (runtime 2.4.0)")
      if (url.endsWith("/network")) throw new Error("fixture-network-secret")
      return new Response("fixture-body-secret", { status: 503 })
    },
    {
      getText: async () => {
        throw new Error("fixture-vault-secret")
      },
    },
  )
  expect(results).toEqual([
    { index: 0, ok: false, status: 503, error: "Webhook returned an HTTP error." },
    { index: 1, ok: false, error: "Webhook delivery failed." },
    { index: 2, ok: false, error: "Webhook delivery failed." },
  ])
})
