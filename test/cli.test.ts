import { expect, spyOn, test } from "bun:test"
import { generateKeyPairSync } from "node:crypto"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { generateX25519Identity } from "age-encryption"
import { run, VERSION } from "../src/cli/run"
import { storeCommand } from "../src/cli/storeCommands"
import type { StoreFetch } from "../src/core/credentials/asc"
import { openStore } from "../src/core/store"
import { readBaseline } from "../src/core/updates/fingerprint"
import { openUpdateStore } from "../src/core/updates/workflow"
import { fakeAscUpload, ipaBytes, xmlPlist } from "./support/ipa"

const cli = fileURLToPath(new URL("../src/cli/main.ts", import.meta.url))

async function command(root: string, settings: Record<string, string | undefined>, ...args: string[]) {
  const child = Bun.spawn([process.execPath, cli, ...args], {
    cwd: root,
    env: settings,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, stdout, stderr }
}

test("--version prints the package version", async () => {
  expect(typeof VERSION).toBe("string")
  expect(await run(["--version"])).toBe(0)
})

test.each([
  [],
  ["-p", "windows", "--profile", "production"],
  ["-p", "ios"],
  ["--profile", "production"],
  ["-p", "all", "--profile"],
  ["-p", "android", "--profile", "production", "--submit"],
])("build returns 2 for invalid arguments %j", async (...args) => {
  expect(await run(["build", ...args])).toBe(2)
})

for (const args of [
  ["update", "--channel", "preview", "--platform", "web"],
  ["update", "--channel", "../preview"],
  ["update", "rollback", "--channel", "preview", "--message", "irrelevant"],
  ["update", "rollout", "--channel", "preview", "101"],
  ["update", "rollout", "--channel", "preview", "1.5"],
  ["serve", "--port", "65536"],
  ["serve", "--host", "http://localhost"],
  ["env", "set", "KEY", "value"],
  ["env", "set", "EXPO_PUBLIC_KEY", "value", "--profile", "preview", "--secret"],
  ["env", "rm", "invalid-name", "--profile", "preview"],
  ["env", "list", "--secret"],
  ["env", "pull", "--profile", "preview", "extra"],
  ["ci", "init", "--platforms", "ios,web"],
  ["ci", "init", "--profile", "un valid"],
  ["status", "unexpected"],
  ["credentials", "android", "import", "--keystore", "upload.jks", "--alias", "upload", "--password", "secret"],
  ["credentials", "asc-key", "--key-id", "KEY", "--issuer-id", "issuer"],
  ["credentials", "ios", "generate", "--bundle-id", "com.example", "--distribution", "simulator"],
  ["devices", "add", "--name", "Phone"],
  ["submit", "--build", "latest", "--to", "play", "--rollout", "0"],
  ["submit", "--build", "latest", "--to", "app-store", "--track", "production"],
]) {
  test(`project commands return 2 for invalid arguments ${args.join(" ")}`, async () => {
    expect(await run(args)).toBe(2)
  })
}

test.each(["update", "serve", "env", "ci", "status", "credentials", "devices", "submit"])(
  "%s has help outside a project",
  async (command) => {
    expect(await run([command, "--help"])).toBe(0)
  },
)

test("CLI Env, Status and CI use project config without exposing vault secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "shipdeck-cli-"))
  const settings = {
    ...process.env,
    SHIPDECK_HOME: join(root, "home"),
    SHIPDECK_VAULT_KEY: await generateX25519Identity(),
  }
  const call = (...args: string[]) => command(root, settings, ...args)
  try {
    await writeFile(join(root, "app.json"), JSON.stringify({ expo: { name: "CLI test" } }))
    await writeFile(join(root, "package.json"), "{}")
    await writeFile(
      join(root, "shipdeck.json"),
      JSON.stringify({
        profiles: { preview: { channel: "preview" } },
        runners: [],
        updates: { storage: "folder:updates", url: "https://updates.example.test" },
        notify: [{ url: "https://example.test/fixture-webhook-secret" }],
      }),
    )
    const secret = "fixture-secret-value"
    expect((await call("env", "set", "TOKEN", secret, "--secret", "--profile", "preview")).code).toBe(0)
    expect((await call("env", "set", "EXPO_PUBLIC_NAME", "harbor", "--profile", "preview")).code).toBe(0)
    const listed = await call("env", "list", "--json")
    expect(listed.code).toBe(0)
    expect(listed.stdout).not.toContain(secret)
    expect(JSON.parse(listed.stdout)).toContainEqual({
      name: "TOKEN",
      values: { preview: null },
      secret: true,
      secretProfiles: ["preview"],
      used: "build",
    })
    const status = await call("status", "--json")
    expect(status.code).toBe(0)
    expect(status.stdout).not.toContain(secret)
    expect(status.stdout).not.toContain("fixture-webhook-secret")
    expect(JSON.parse(status.stdout)).toMatchObject({
      project: { name: "CLI test" },
      env: JSON.parse(listed.stdout),
      channels: [{ name: "preview" }],
    })
    expect((await call("env", "pull", "--profile", "preview", "--json")).code).toBe(0)
    expect(await readFile(join(root, ".env.preview"), "utf8")).toContain(`TOKEN=${secret}`)
    expect((await call("env", "rm", "TOKEN", "--profile", "preview")).code).toBe(0)
    expect((await call("env", "--json")).stdout).not.toContain("TOKEN")

    const workflow = await call("ci", "init", "--platforms", "android", "--profile", "preview", "--json")
    expect(workflow.code).toBe(0)
    const path = join(root, ".github", "workflows", "shipdeck.yml")
    expect(JSON.parse(workflow.stdout)).toEqual({ path: await realpath(path) })
    expect(await readFile(path, "utf8")).toContain("build -p android --profile preview")
    expect((await call("ci", "init")).code).toBe(1)
    expect((await call("ci", "init", "--force")).code).toBe(0)

    expect((await call("update", "--channel", "production")).code).toBe(1)
    const missing = await call("update", "--channel", "preview", "--platform", "android")
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain("No saved fingerprint")
    expect((await call("update", "rollout", "--channel", "preview", "50")).code).toBe(1)
    expect((await call("update", "rollback", "--channel", "preview")).code).toBe(1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

test.skipIf(process.platform === "win32")(
  "CLI build saves a baseline and update publishes, rolls out, rolls back and blocks",
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "shipdeck-cli-update-")))
    const settings = {
      ...process.env,
      SHIPDECK_HOME: join(root, "home"),
      SHIPDECK_TEST_HASH: "original",
      JAVA_HOME: join(root, "jdk"),
      ANDROID_HOME: join(root, "sdk"),
      SHIPDECK_VAULT_KEY: await generateX25519Identity(),
    }
    const call = (...args: string[]) => command(root, settings, ...args)
    try {
      const bin = join(root, "node_modules", ".bin")
      const android = join(root, "android")
      await Promise.all([
        mkdir(bin, { recursive: true }),
        mkdir(android),
        mkdir(join(settings.JAVA_HOME, "bin"), { recursive: true }),
        mkdir(join(settings.ANDROID_HOME, "platforms", "android-35"), { recursive: true }),
      ])
      await writeFile(join(settings.JAVA_HOME, "bin", "java"), `#!/bin/sh\necho 'openjdk version "17"' >&2\n`, {
        mode: 0o700,
      })
      await writeFile(join(root, "app.json"), '{"expo":{"version":"1.0.0","runtimeVersion":"1.0.0"}}')
      await writeFile(join(root, "package.json"), "{}")
      await writeFile(
        join(root, "shipdeck.json"),
        JSON.stringify({
          profiles: { preview: { channel: "preview" } },
          runners: [],
          updates: { storage: "folder:.shipdeck/files", url: "https://updates.example.test" },
          notify: [{ url: "vault:missing-target" }],
          cache: { enabled: false },
        }),
      )
      await writeFile(
        join(android, "gradlew"),
        `#!/bin/sh
mkdir -p app/build/outputs/bundle/release
printf bundle > app/build/outputs/bundle/release/test.aab
`,
        { mode: 0o700 },
      )
      await writeFile(
        join(bin, "fingerprint"),
        `#!/bin/sh
test "$1 $2 $3" = "fingerprint:generate --platform android" || exit 2
printf '{"hash":"%s","sources":[{"type":"contents","id":"expoConfig","hash":"%s","contents":"fixture-must-not-be-saved"}]}' "$SHIPDECK_TEST_HASH" "$SHIPDECK_TEST_HASH"
`,
        { mode: 0o700 },
      )
      await writeFile(
        join(bin, "expo"),
        `#!/bin/sh
if [ "$1" = config ]; then
  printf '{"version":"1.0.0","runtimeVersion":"1.0.0"}'
  exit
fi
test "$1 $2 $3 $4" = "export --platform android --output-dir" || exit 2
mkdir -p "$5"
printf bundle > "$5/android.hbc"
printf '{"fileMetadata":{"android":{"bundle":"android.hbc","assets":[]}}}' > "$5/metadata.json"
`,
        { mode: 0o700 },
      )
      const dir = join(settings.SHIPDECK_HOME, "vault")
      const { openVault } = await import("../src/core/vault")
      const vault = await openVault(dir, {
        kind: "env",
        get: async () => settings.SHIPDECK_VAULT_KEY,
        set: async () => {},
      })
      await vault.put(
        "android-signing",
        "keystore",
        JSON.stringify({
          bytes: Buffer.from("fixture keystore").toString("base64"),
          alias: "fixture",
          storePassword: "fixture-store-password",
          keyPassword: "fixture-key-password",
        }),
        { kind: "keystore" },
      )
      const result = await call("build", "-p", "android", "--profile", "preview", "--json")
      expect(result).toMatchObject({ code: 0 })
      const build = JSON.parse(result.stdout)
      expect(build.cache).toBeUndefined()
      const buildId = build.id
      expect(await readBaseline(root, buildId)).toEqual({
        buildNumber: 1,
        fingerprint: "original",
        platform: "android",
        sources: [{ type: "contents", id: "expoConfig", hash: "original" }],
      })
      const publish = (message: string) =>
        call("update", "--channel", "preview", "--platform", "android", "--message", message, "--json")
      const first = await publish("first")
      expect(first.code).toBe(0)
      expect((await publish("second")).code).toBe(0)
      const rollout = await call("update", "rollout", "--channel", "preview", "25", "--json")
      expect(rollout.code).toBe(0)
      expect(JSON.parse(rollout.stdout)).toEqual({ channel: "preview", rolloutPercent: 25 })
      const rollback = await call("update", "rollback", "--channel", "preview", "--json")
      expect(rollback.code).toBe(0)
      expect(JSON.parse(rollback.stdout)).toMatchObject({ message: `Roll back to ${JSON.parse(first.stdout).id}` })

      settings.SHIPDECK_TEST_HASH = "changed"
      const blocked = await publish("blocked")
      expect(blocked.code).toBe(1)
      expect(JSON.parse(blocked.stdout)).toMatchObject({
        blocked: { changes: [{ kind: "modified", label: "expoConfig" }] },
      })
      const updates = openUpdateStore(root)
      try {
        expect(updates.listUpdates()).toHaveLength(3)
      } finally {
        updates.close()
      }
      const buildStore = openStore(join(settings.SHIPDECK_HOME, "shipdeck.db"))
      try {
        buildStore.insertBuild({
          os: "android",
          state: "ok",
          runner: "local",
          profile: "preview",
          projectRoot: root,
          version: "1.0.0",
          buildNumber: 2,
          by: { kind: "human", name: "you" },
          commit: "",
          branch: "",
          steps: [],
          createdAt: Date.now(),
          finishedAt: Date.now() + 1000,
        })
      } finally {
        buildStore.close()
      }
      expect((await publish("newest baseline is missing")).stderr).toContain(
        "No saved fingerprint for the newest successful android build",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
  30_000,
)

test("store commands verify credentials, register a device, and record approved store uploads", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "shipdeck-cli-store-")))
  const home = join(root, "home")
  const previous = { ...process.env }
  const set = {
    SHIPDECK_HOME: home,
    SHIPDECK_VAULT_KEY: await generateX25519Identity(),
    SHIPDECK_KEYSTORE_PASSWORD: "fixture-store-password",
    SHIPDECK_KEY_PASSWORD: "fixture-key-password",
  }
  Object.assign(process.env, set)
  const output = spyOn(console, "log").mockImplementation(() => {})
  try {
    await writeFile(join(root, "package.json"), "{}")
    await writeFile(
      join(root, "app.json"),
      JSON.stringify({
        expo: { ios: { bundleIdentifier: "com.example.ios" }, android: { package: "com.example.android" } },
      }),
    )
    const p8 = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" })
    const play = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "pem", type: "pkcs8" })
    await writeFile(join(root, "AuthKey.p8"), p8)
    await writeFile(
      join(root, "play.json"),
      JSON.stringify({ client_email: "uploader@example.test", private_key: play }),
    )
    await writeFile(join(root, "upload.jks"), "fixture keystore")
    const device = {
      id: "device",
      type: "devices",
      attributes: { name: "Test phone", udid: "12345", platform: "IOS", status: "ENABLED" },
    }
    let registered = false
    let release: unknown
    let appleNotes: unknown
    let verified = false
    const ipa = ipaBytes(xmlPlist("com.example.ios", "1.0", "9"))
    const ascUpload = fakeAscUpload({ fileSize: ipa.length })
    const request: StoreFetch = async (url, init) => {
      const address = new URL(url)
      if (address.hostname === "uploads.example.test" || address.pathname.startsWith("/v1/buildUpload")) {
        return ascUpload.fetch(url, init)
      }
      if (address.hostname === "api.appstoreconnect.apple.com") {
        expect(String(new Headers(init?.headers).get("Authorization")).startsWith("Bearer ey")).toBe(true)
        if (address.pathname === "/v1/apps") {
          if (address.searchParams.get("filter[bundleId]") === "com.example.ios") {
            return Response.json({ data: [{ id: "apple-app", attributes: { bundleId: "com.example.ios" } }] })
          }
          expect(address.searchParams.get("limit")).toBe("1")
          verified = true
          return Response.json({ data: [] })
        }
        if (address.pathname === "/v1/builds") {
          expect(address.searchParams.get("filter[app]")).toBe("apple-app")
          expect(address.searchParams.get("filter[version]")).toBe("9")
          return Response.json({
            data: [
              {
                id: "apple-build",
                attributes: { uploadedDate: new Date().toISOString() },
                relationships: { preReleaseVersion: { data: { id: "apple-version" } } },
              },
            ],
            included: [{ id: "apple-version", attributes: { version: "1.0", platform: "IOS" } }],
          })
        }
        if (address.pathname === "/v1/builds/apple-build/betaBuildLocalizations") {
          return Response.json({ data: [] })
        }
        if (address.pathname === "/v1/betaBuildLocalizations") {
          expect(init?.method).toBe("POST")
          appleNotes = JSON.parse(String(init?.body))
          return Response.json({ data: { id: "notes" } })
        }
        expect(address.pathname).toBe("/v1/devices")
        if (init?.method === "POST") {
          expect(JSON.parse(String(init.body)).data.attributes.udid).toBe(device.attributes.udid)
          registered = true
          return Response.json({ data: device })
        }
        return Response.json({ data: registered ? [device] : [] })
      }
      if (address.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "fixture-access-token" })
      expect(address.pathname).toContain("/applications/com.example.android/")
      if (address.pathname.endsWith("/edits")) return Response.json({ id: "edit" })
      if (address.pathname.endsWith("/bundles")) return Response.json({ versionCode: 42 })
      if (address.pathname.endsWith("/tracks/production")) release = JSON.parse(String(init?.body))
      return Response.json({})
    }
    const call = async (name: Parameters<typeof storeCommand>[0], ...args: string[]) => {
      output.mockClear()
      const code = await storeCommand(name, [...args, "--json"], root, {
        fetch: request,
        spawn(argv, options) {
          expect(argv[0]).toBe("keytool")
          expect(argv).not.toContain(set.SHIPDECK_KEYSTORE_PASSWORD)
          expect(options.env?.SHIPDECK_KEYTOOL_PASSWORD === set.SHIPDECK_KEYSTORE_PASSWORD).toBe(true)
          return { exited: Promise.resolve(0), stdout: new Blob().stream(), stderr: new Blob().stream() }
        },
      })
      const raw = output.mock.calls[0]?.[0]
      if (typeof raw !== "string") throw new Error("Expected JSON output")
      expect(raw).not.toContain("PRIVATE KEY")
      expect(raw).not.toContain(set.SHIPDECK_KEYSTORE_PASSWORD)
      return { code, body: JSON.parse(raw) }
    }
    expect(
      await call("credentials", "asc-key", "--key-id", "KEY", "--issuer-id", "issuer", "--p8", "AuthKey.p8"),
    ).toMatchObject({ code: 0, body: { keyId: "KEY" } })
    expect(verified).toBe(true)
    expect((await call("credentials", "play-key", "--json-key", "play.json")).code).toBe(0)
    expect((await call("credentials", "android", "import", "--keystore", "upload.jks", "--alias", "upload")).code).toBe(
      0,
    )
    expect((await call("credentials", "list")).body).toContainEqual(
      expect.objectContaining({ id: "android:keystore", state: "ok" }),
    )
    expect(await call("devices", "add", "--name", "Test phone", "--udid", "12345")).toEqual({ code: 0, body: [device] })
    expect(await call("devices")).toEqual({ code: 0, body: [device] })

    const artifact = join(root, "app.aab")
    await writeFile(artifact, "bundle")
    const store = openStore(join(home, "shipdeck.db"))
    try {
      const buildRecord = {
        projectRoot: root,
        artifact,
        os: "android",
        profile: "production",
        runner: "local",
        state: "ok",
        version: "1.0",
        buildNumber: 42,
        commit: "",
        branch: "",
        steps: [],
        createdAt: Date.now(),
        by: { kind: "ci", name: "build job" },
      } as const
      const build = store.insertBuild({ ...buildRecord, steps: [] })
      const denied = await command(
        root,
        { ...process.env, ...set },
        "submit",
        "--build",
        "latest",
        "--to",
        "play",
        "--json",
      )
      expect(denied.code).toBe(1)
      expect(denied.stdout).toContain("--yes")
      expect(store.listSubmissions()).toEqual([])
      await writeFile(join(root, "notes.txt"), "New features")
      expect(
        await call(
          "submit",
          "--build",
          "latest",
          "--to",
          "play",
          "--yes",
          "--track",
          "production",
          "--rollout",
          "10",
          "--notes",
          "notes.txt",
        ),
      ).toMatchObject({ code: 0, body: { buildId: build.id } })
      expect(release).toMatchObject({
        track: "production",
        releases: [{ userFraction: 0.1, releaseNotes: [{ language: "en-US", text: "New features" }] }],
      })
      expect(store.listSubmissions()).toMatchObject([
        { state: "ok", track: "production", by: { kind: "human", name: "you" } },
      ])
      const ipaPath = join(root, "app.ipa")
      await writeFile(ipaPath, ipa)
      const appleBuild = store.insertBuild({
        ...buildRecord,
        steps: [],
        artifact: ipaPath,
        os: "ios",
        buildNumber: 9,
      })
      expect(
        await call("submit", "--build", "latest", "--to", "app-store", "--yes", "--notes", "notes.txt"),
      ).toMatchObject({ code: 0, body: { buildId: appleBuild.id, track: "testflight", uploadId: "upload-id" } })
      expect(appleNotes).toMatchObject({
        data: {
          attributes: { whatsNew: "New features", locale: "en-US" },
          relationships: { build: { data: { id: "apple-build" } } },
        },
      })
    } finally {
      store.close()
    }
  } finally {
    output.mockRestore()
    for (const key of Object.keys(set)) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
    await rm(root, { recursive: true, force: true })
  }
})

test("cache reports and clears only recognized kinds outside an Expo project", async () => {
  const root = await mkdtemp(join(tmpdir(), "shipdeck-cache-cli-"))
  try {
    const dir = join(root, "cache override")
    const settings = { ...process.env, SHIPDECK_CACHE_DIR: dir }
    const call = (...args: string[]) => command(root, settings, "cache", ...args)
    for (const kind of ["gradle", "pods", "derived", "unrelated"]) {
      await mkdir(join(dir, kind), { recursive: true })
      await writeFile(join(dir, kind, "entry"), kind)
    }
    const listing = await call("--json")
    expect(listing.code).toBe(0)
    expect(JSON.parse(listing.stdout)).toEqual({
      directory: dir,
      kinds: {
        gradle: { bytes: 6, partial: false },
        pods: { bytes: 4, partial: false },
        derived: { bytes: 7, partial: false },
      },
    })
    const pods = await call("clear", "--kind", "pods", "--json")
    expect(pods.code).toBe(0)
    expect(JSON.parse(pods.stdout)).toEqual({ directory: dir, removed: ["pods"] })
    expect((await call("clear", "--kind", "../unrelated")).code).toBe(2)
    const remaining = await call("clear", "--json")
    expect(remaining.code).toBe(0)
    expect(JSON.parse(remaining.stdout)).toEqual({ directory: dir, removed: ["gradle", "derived"] })
    expect(await readFile(join(dir, "unrelated", "entry"), "utf8")).toBe("unrelated")
    expect(JSON.parse((await call("clear", "--json")).stdout).removed).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
