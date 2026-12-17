import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { generateKeyPairSync } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { generateX25519Identity } from "age-encryption"
import { storeCommand } from "../src/cli/storeCommands"
import { playKeyName } from "../src/core/credentials/accounts"
import type { StoreFetch } from "../src/core/credentials/asc"
import { vaultDir } from "../src/core/paths"
import { openStore } from "../src/core/store"
import { appStoreKeyScope } from "../src/core/submit/appstore"
import { playKeyScope } from "../src/core/submit/play"
import { openVault } from "../src/core/vault"

const cli = fileURLToPath(new URL("../src/cli/main.ts", import.meta.url))
let root: string
let home: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "shipdeck-submit-binary-"))
  home = join(root, "home")
  writeFileSync(join(root, "Demo.ipa"), "fixture")
  writeFileSync(join(root, "Demo.aab"), "fixture")
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

async function submit(args: string[], extraEnv: Record<string, string | undefined> = {}) {
  const child = Bun.spawn([process.execPath, cli, "submit", ...args, "--json"], {
    cwd: root,
    env: { ...process.env, SHIPDECK_HOME: home, SHIPDECK_AGENT_TOKEN: undefined, ...extraEnv },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
    killSignal: "SIGKILL",
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, stdout, stderr }
}

for (const args of [
  ["--ipa", "Demo.ipa", "--to", "play"],
  ["--aab", "Demo.aab", "--to", "app-store"],
  ["--ipa", "Demo.ipa", "--aab", "Demo.aab", "--to", "app-store"],
  ["--aab", "Demo.aab", "--build", "latest", "--to", "play"],
  ["--ipa", "Demo.ipa", "--package", "org.demo", "--to", "app-store"],
  ["--aab", "Demo.aab", "--package", "../../demo", "--to", "play"],
]) {
  test(`rejects incompatible binary submission arguments ${args.join(" ")}`, async () => {
    expect((await submit([...args, "--yes"])).code).toBe(2)
  })
}

test("validates the file, identifier, and approval for standalone submissions", async () => {
  mkdirSync(join(root, "directory.ipa"))
  for (const [args, error] of [
    [["--ipa", "Demo.aab", "--to", "app-store", "--yes"], "requires a .ipa file"],
    [["--ipa", "directory.ipa", "--to", "app-store", "--yes"], "does not exist"],
    [["--aab", "missing.aab", "--to", "play", "--yes"], "does not exist"],
    [["--ipa", "Demo.ipa", "--to", "app-store", "--yes"], "Specify --bundle-id"],
    [["--aab", "Demo.aab", "--to", "play", "--yes"], "Specify --package"],
    [["--aab", "Demo.aab", "--to", "play", "--package", "org.demo"], "requires --yes"],
  ] as const) {
    const result = await submit([...args])
    expect(result.code).toBe(1)
    expect(result.stdout).toContain(error)
  }
  const denied = await submit(["--ipa", "Demo.ipa", "--to", "app-store", "--bundle-id", "org.demo", "--yes"], {
    SHIPDECK_AGENT_TOKEN: "fixture-agent",
  })
  expect(denied.code).toBe(1)
  expect(denied.stdout).toContain("where a person approves it")
})

test("submits external binaries through the App Store and Play flows with human attribution", async () => {
  const env = {
    SHIPDECK_HOME: home,
    SHIPDECK_VAULT_KEY: await generateX25519Identity(),
    SHIPDECK_AGENT_TOKEN: undefined,
  }
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const output = spyOn(console, "log").mockImplementation(() => {})
  try {
    const vault = await openVault(vaultDir())
    const p8 = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" })
    const play = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" })
    await vault.put(appStoreKeyScope, "AuthKey_KEY.p8", p8, {
      kind: "store-key",
      info: { keyId: "KEY", issuerId: "issuer" },
    })
    await vault.put(
      playKeyScope,
      playKeyName,
      JSON.stringify({ client_email: "demo@example.test", private_key: play }),
      { kind: "store-key" },
    )
    const fetch: StoreFetch = async (url, init) => {
      const address = new URL(url)
      if (address.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "fixture-key" })
      expect(address.pathname).toContain("/applications/org.demo.android/")
      if (address.pathname.endsWith("/edits")) return Response.json({ id: "edit" })
      if (address.pathname.endsWith("/bundles")) {
        expect(await new Response(init?.body).text()).toBe("fixture")
        return Response.json({ versionCode: 5 })
      }
      return Response.json({})
    }
    expect(
      await storeCommand(
        "submit",
        ["--ipa", "Demo.ipa", "--to", "app-store", "--bundle-id", "org.demo.ios", "--yes"],
        root,
        {
          spawn(argv) {
            expect(argv).toContain(join(root, "Demo.ipa"))
            return {
              stdout: new Blob(['{"delivery-uuid":"fixture"}']).stream(),
              stderr: new Blob().stream(),
              exited: Promise.resolve(0),
            }
          },
        },
      ),
    ).toBe(0)

    // With no explicit package flag the CLI uses the nearest Kotlin project's applicationId.
    mkdirSync(join(root, "app"))
    writeFileSync(join(root, "settings.gradle.kts"), 'rootProject.name = "Demo"')
    writeFileSync(join(root, "app/build.gradle.kts"), 'applicationId = "org.demo.android"')
    expect(await storeCommand("submit", ["--aab", "Demo.aab", "--to", "play", "--yes"], root, { fetch })).toBe(0)
    const store = openStore()
    try {
      expect(store.listSubmissions()).toMatchObject([
        { store: "play", state: "ok", by: { kind: "human" } },
        { store: "app-store", state: "ok", by: { kind: "human" } },
      ])
    } finally {
      store.close()
    }
  } finally {
    output.mockRestore()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test.skipIf(process.platform !== "darwin")("reads release notes version from the top-level app in an IPA", async () => {
  const { readIpaVersion } = await import("../src/core/submit/ipa")
  const app = join(root, "Payload", "Demo.app")
  const extension = join(app, "PlugIns", "Share.appex")
  mkdirSync(extension, { recursive: true })
  const plist = (version: string, build: string) => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${build}</string></dict></plist>`
  writeFileSync(join(app, "Info.plist"), plist("1.2.3", "45.2"))
  writeFileSync(join(extension, "Info.plist"), plist("8.9.0", "81"))
  const artifact = join(root, "Versioned.ipa")
  const zip = Bun.spawn(["zip", "-q", "-r", artifact, "Payload"], {
    cwd: root,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    timeout: 5_000,
    killSignal: "SIGKILL",
  })
  expect(await zip.exited).toBe(0)
  expect(await readIpaVersion(artifact)).toEqual({ version: "1.2.3", buildNumber: "45.2" })
})
