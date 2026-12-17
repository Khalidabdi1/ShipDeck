import { afterEach, expect, test } from "bun:test"
import { generateKeyPairSync, verify } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ascClient, ascToken, type StoreFetch } from "../../src/core/credentials/asc"
import type { Build, Submission } from "../../src/core/model"
import { appStoreKeyScope, uploadToAppStore } from "../../src/core/submit/appstore"
import { submitBuild } from "../../src/core/submit/index"
import { playKeyScope, playToken, uploadToPlay } from "../../src/core/submit/play"
import { fileKeyStore, openVault } from "../../src/core/vault"

function jwtParts(token: string) {
  const [header, claims, signature] = token.split(".")
  if (!header || !claims || !signature) throw new Error("Invalid JWT segments.")
  return {
    header: JSON.parse(Buffer.from(header, "base64url").toString()),
    claims: JSON.parse(Buffer.from(claims, "base64url").toString()),
    data: Buffer.from(`${header}.${claims}`),
    signature: Buffer.from(signature, "base64url"),
  }
}

const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
const appleKey = {
  keyId: "KEY123",
  issuerId: "issuer-1",
  p8: ec.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
}
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
const account = {
  client_email: "upload@example.invalid",
  private_key: rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  private_key_id: "play-key",
}
const paths: string[] = []
afterEach(() => {
  for (const path of paths.splice(0)) rmSync(path, { recursive: true, force: true })
})

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "shipdeck-submit-test-"))
  paths.push(dir)
  const path = join(dir, "vault")
  return { dir, vault: await openVault(path, fileKeyStore(path)) }
}

test("ASC and Play JWTs have the required claims and valid signatures", async () => {
  const apple = jwtParts(await ascToken(appleKey))
  expect(apple.header).toEqual({ alg: "ES256", typ: "JWT", kid: "KEY123" })
  expect(apple.claims).toMatchObject({ aud: "appstoreconnect-v1", iss: "issuer-1" })
  expect(apple.claims.exp - apple.claims.iat).toBe(1200)
  expect(verify("sha256", apple.data, { key: ec.publicKey, dsaEncoding: "ieee-p1363" }, apple.signature)).toBe(true)
  const google = jwtParts(await playToken(account))
  expect(google.header).toEqual({ alg: "RS256", typ: "JWT", kid: "play-key" })
  expect(google.claims).toMatchObject({
    iss: account.client_email,
    aud: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/androidpublisher",
  })
  expect(google.claims.exp - google.claims.iat).toBe(3600)
  expect(verify("sha256", google.data, rsa.publicKey, google.signature)).toBe(true)
})

test("ASC follows pagination, retries 429 once and sends typed resource relationships", async () => {
  const calls: { path: string; method?: string; body?: unknown }[] = []
  const delays: number[] = []
  const asc = ascClient({
    key: appleKey,
    sleep: async (delay) => delays.push(delay),
    fetch: async (url, init) => {
      const authorization = new Headers(init?.headers).get("Authorization")
      expect(authorization?.startsWith("Bearer ")).toBe(true)
      const { pathname, search } = new URL(url)
      calls.push({
        path: pathname + search,
        method: init?.method,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      })
      if (calls.length === 1) return new Response(null, { status: 429, headers: { "Retry-After": "2" } })
      if (pathname.endsWith("/bundleIds") && !search.includes("cursor")) {
        return Response.json({ data: [], links: { next: "/v1/bundleIds?cursor=2" } })
      }
      if (pathname.endsWith("/bundleIds")) {
        return Response.json({
          data: [{ id: "bundle", attributes: { identifier: "com.example.app", platform: "IOS" } }],
        })
      }
      if (init?.method === "DELETE") return new Response(null, { status: 204 })
      return Response.json({ data: { id: "record" } })
    },
  })
  expect((await asc.findBundleId("com.example.app"))?.id).toBe("bundle")
  await asc.createCertificate("csr", "DISTRIBUTION")
  await asc.revokeCertificate("cert")
  await asc.createProfile("Store", "IOS_APP_STORE", "bundle", ["cert"])
  await asc.registerDevice("Phone", "udid", "IOS")
  await asc.deleteProfile("profile")
  expect(delays).toEqual([2000])
  expect(calls.map(({ path }) => path)).toEqual([
    "/v1/bundleIds?limit=200&filter%5Bidentifier%5D=com.example.app",
    "/v1/bundleIds?limit=200&filter%5Bidentifier%5D=com.example.app",
    "/v1/bundleIds?cursor=2",
    "/v1/certificates",
    "/v1/certificates/cert",
    "/v1/profiles",
    "/v1/devices",
    "/v1/profiles/profile",
  ])
  expect(calls[5]?.body).toMatchObject({
    data: {
      relationships: {
        bundleId: { data: { type: "bundleIds", id: "bundle" } },
        certificates: { data: [{ type: "certificates", id: "cert" }] },
      },
    },
  })
})

test("ASC errors preserve title and detail while redacting the bearer token", async () => {
  let calls = 0
  const asc = ascClient({
    key: appleKey,
    sleep: async () => {},
    fetch: async (_url, init) => {
      calls++
      const token = new Headers(init?.headers).get("Authorization")
      return Response.json({ errors: [{ title: "Slow down", detail: `Retry later ${token}` }] }, { status: 429 })
    },
  })
  await expect(asc.listCertificates()).rejects.toThrow("Slow down: Retry later Bearer [redacted]")
  expect(calls).toBe(2)
})

test.each([
  { ext: "aab", fail: false },
  { ext: "aab", fail: true },
  { ext: "apk", fail: true },
])("Google Play edit flow ($ext, failure=$fail)", async ({ ext, fail }) => {
  const { dir, vault } = await fixture()
  const path = join(dir, `app.${ext}`)
  writeFileSync(path, "artifact")
  await vault.put(playKeyScope, "service-account", JSON.stringify(account), { kind: "store-key" })
  const calls: string[] = []
  const request: StoreFetch = async (url, init) => {
    const { pathname, search } = new URL(url)
    calls.push(`${init?.method} ${pathname}${search}`)
    if (pathname === "/token") {
      const assertion = new URLSearchParams(String(init?.body)).get("assertion")
      expect(Boolean(assertion)).toBe(true)
      return Response.json({ access_token: "test-token" })
    }
    expect(new Headers(init?.headers).get("Authorization") === "Bearer test-token").toBe(true)
    if (pathname.endsWith("/edits")) return Response.json({ id: "new-edit" })
    if (pathname.startsWith("/upload")) {
      expect(new Headers(init?.headers).get("Content-Type")).toBe("application/octet-stream")
      expect(await new Response(init?.body).text()).toBe("artifact")
      return Response.json({ versionCode: 42 })
    }
    if (init?.method === "PUT") {
      expect(JSON.parse(String(init.body))).toEqual({
        track: "production",
        releases: [
          {
            versionCodes: ["42"],
            status: "inProgress",
            userFraction: 0.15,
            releaseNotes: [{ language: "en-US", text: "Changes" }],
          },
        ],
      })
      return Response.json({})
    }
    if (pathname.endsWith(":commit") && fail)
      return Response.json({ error: { message: "Commit rejected" } }, { status: 400 })
    return new Response(null, { status: 204 })
  }
  const upload = uploadToPlay({
    artifact: path,
    packageName: "com.example.app",
    track: "production",
    rollout: 15,
    notes: "Changes",
    vault,
    fetch: request,
  })
  if (fail) await expect(upload).rejects.toThrow("Commit rejected")
  else await expect(upload).resolves.toEqual({ editId: "new-edit", versionCode: 42 })
  const edits = "/androidpublisher/v3/applications/com.example.app/edits"
  expect(calls).toEqual([
    "POST /token",
    `POST ${edits}`,
    `POST /upload${edits}/new-edit/${ext === "aab" ? "bundles" : "apks"}?uploadType=media`,
    `PUT ${edits}/new-edit/tracks/production`,
    `POST ${edits}/new-edit:commit`,
    ...(fail ? [`DELETE ${edits}/new-edit`] : []),
  ])
})

test.each([false, true])("altool keeps the p8 private and removes it after upload (failure=%s)", async (fail) => {
  const { dir, vault } = await fixture()
  const filename = "AuthKey_KEY123.p8"
  await vault.put(appStoreKeyScope, filename, appleKey.p8, { kind: "store-key" })
  let p8Path = ""
  const progress: string[] = []
  const upload = uploadToAppStore({
    ipa: join(dir, "app.ipa"),
    key: appleKey,
    vault,
    via: "altool",
    onAltoolProgress: (line) => progress.push(line),
    spawn(argv, options) {
      const keyDir = options.env?.API_PRIVATE_KEYS_DIR
      if (!keyDir) throw new Error("Missing key directory.")
      p8Path = join(keyDir, filename)
      expect(argv).toEqual([
        "xcrun",
        "altool",
        "--upload-app",
        "-f",
        join(dir, "app.ipa"),
        "-t",
        "ios",
        "--api-key",
        "KEY123",
        "--api-issuer",
        "issuer-1",
        "--output-format",
        "json",
        "--show-progress",
      ])
      expect(options.timeout).toBe(3_600_000)
      expect(statSync(p8Path).mode & 0o777).toBe(0o600)
      expect(readFileSync(p8Path, "utf8") === appleKey.p8).toBe(true)
      return {
        exited: Promise.resolve(fail ? 1 : 0),
        stdout: new Blob([
          JSON.stringify(fail ? { "product-errors": [{ message: "Invalid build" }] } : { "delivery-uuid": "delivery" }),
        ]).stream(),
        stderr: new Blob([`Uploading 50%\n${appleKey.p8}`]).stream(),
      }
    },
  })
  if (fail) await expect(upload).rejects.toThrow("Invalid build")
  else await expect(upload).resolves.toEqual({ deliveryId: "delivery" })
  expect(progress).toContain("Uploading 50%")
  expect(progress.some((line) => line.includes("PRIVATE KEY"))).toBe(false)
  expect(existsSync(p8Path)).toBe(false)
})

test("submission requires a human before any store or upload operation", async () => {
  const { vault } = await fixture()
  const build: Build = {
    id: 1,
    os: "ios",
    profile: "production",
    version: "0.1.0",
    buildNumber: 4,
    state: "ok",
    runner: "local",
    by: { kind: "agent", name: "agent" },
    commit: "abc",
    branch: "main",
    createdAt: 1,
    steps: [],
    artifact: "app.ipa",
  }
  const records: Submission[] = []
  const store = {
    insertSubmission(row: Omit<Submission, "id">) {
      const submission = { ...row, id: 1 }
      records.push(submission)
      return submission
    },
    updateSubmission(_id: number, patch: Partial<Submission>) {
      return Object.assign(records[0] ?? {}, patch) as Submission
    },
  }
  await expect(
    submitBuild({ store, build, target: "app-store", track: "testflight", approvedBy: build.by, key: appleKey, vault }),
  ).rejects.toThrow("human approval")
  expect(records).toHaveLength(0)
  await expect(
    submitBuild({
      store,
      build,
      target: "app-store",
      track: "testflight",
      approvedBy: { kind: "human", name: "Reviewer" },
      key: appleKey,
      vault,
    }),
  ).rejects.toThrow("Vault has no")
  expect(records[0]).toMatchObject({
    state: "failed",
    detail: "Store upload failed.",
    by: { kind: "human", name: "Reviewer" },
  })
})
