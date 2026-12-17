import { afterEach, expect, test } from "bun:test"
import { createHash, generateKeyPairSync } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SigningSpawn } from "../../src/core/credentials/command"
import { appStoreKeyScope, uploadToAppStore } from "../../src/core/submit/appstore"
import { parseIpaPlist, readIpaMetadata } from "../../src/core/submit/ipa"
import { fileKeyStore, openVault } from "../../src/core/vault"
import { fakeAscUpload, ipaBytes, xmlPlist } from "../support/ipa"

const key = { keyId: "TEST", issuerId: "test-issuer" }
const p8 = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" })
const directories: string[] = []
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function artifact(bytes: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), "shipdeck-asc-upload-"))
  directories.push(dir)
  const ipa = join(dir, "Demo.ipa")
  writeFileSync(ipa, bytes)
  return { ipa, dir }
}

async function fixture(plist = xmlPlist()) {
  const bytes = ipaBytes(plist)
  const { ipa, dir } = artifact(bytes)
  const location = join(dir, "vault")
  const vault = await openVault(location, fileKeyStore(location))
  await vault.put(appStoreKeyScope, "AuthKey_TEST.p8", p8, { kind: "store-key" })
  const delays: number[] = []
  const warnings: string[] = []
  const options = {
    ipa,
    vault,
    key,
    sleep: async (ms: number) => delays.push(ms),
    onWarning: (message: string) => warnings.push(message),
  }
  return { options, bytes, delays, warnings }
}

test("ASC upload sends the exact requests, streams the IPA parts and checksum, then polls to completion", async () => {
  const { options, bytes, delays, warnings } = await fixture()
  const warning = { description: "Apple processing warning" }
  const api = fakeAscUpload({
    fileSize: bytes.length,
    states: [
      { state: "AWAITING_UPLOAD" },
      { state: "PROCESSING", warnings: [warning] },
      { state: "COMPLETE", warnings: [warning] },
    ],
  })
  const progress: number[] = []
  expect(
    await uploadToAppStore({
      ...options,
      fetch: api.fetch,
      onProgress(done, total) {
        expect(total).toBe(bytes.length)
        progress.push(done)
      },
    }),
  ).toEqual({ uploadId: "upload-id" })
  expect(api.calls[0]?.query.get("filter[bundleId]")).toBe("com.example.ios")
  expect(api.calls[0]?.query.get("limit")).toBe("2")
  expect(api.calls.filter(({ body }) => body).map(({ body }) => body)).toEqual([
    {
      data: {
        type: "buildUploads",
        attributes: { cfBundleShortVersionString: "1.2.3", cfBundleVersion: "45", platform: "IOS" },
        relationships: { app: { data: { type: "apps", id: "apple-app" } } },
      },
    },
    {
      data: {
        type: "buildUploadFiles",
        attributes: { fileName: "Demo.ipa", fileSize: bytes.length, uti: "com.apple.ipa", assetType: "ASSET" },
        relationships: { buildUpload: { data: { type: "buildUploads", id: "upload-id" } } },
      },
    },
    {
      data: {
        type: "buildUploadFiles",
        id: "file-id",
        attributes: {
          uploaded: true,
          sourceFileChecksums: { file: { hash: createHash("md5").update(bytes).digest("hex"), algorithm: "MD5" } },
        },
      },
    },
  ])
  for (const { label, headers } of api.calls) {
    if (label.startsWith("PUT /")) {
      expect(headers.has("Authorization")).toBe(false)
      expect(headers.get("X-Upload-Part")).toBe(label.slice(5))
    } else {
      expect(headers.get("Authorization")?.startsWith("Bearer ey")).toBe(true)
    }
  }
  expect(Buffer.concat([...api.parts.entries()].sort(([a], [b]) => a - b).map(([, part]) => part))).toEqual(bytes)
  expect(api.peak()).toBe(4)
  expect(progress).toEqual([...progress].sort((a, b) => a - b))
  expect(progress).toHaveLength(6)
  expect(progress.at(-1)).toBe(bytes.length)
  expect(delays).toEqual([10_000, 10_000])
  expect(warnings).toContain("Apple processing warning")
  expect(warnings.filter((message) => message === warning.description)).toHaveLength(1)
})

test("retries a 503 part and skips polling with no wait", async () => {
  const { options, bytes, delays } = await fixture()
  const api = fakeAscUpload({ fileSize: bytes.length, retryPart: 1 })
  expect(await uploadToAppStore({ ...options, fetch: api.fetch, wait: false })).toEqual({ uploadId: "upload-id" })
  expect(api.calls.filter(({ label }) => label === "PUT /1")).toHaveLength(2)
  expect(api.calls.at(-1)?.label).toBe("PATCH /v1/buildUploadFiles/file-id")
  expect(delays).toEqual([1000])
})

test("retries a network failure four times and keeps the signed URL out of the error", async () => {
  const { options, bytes, delays } = await fixture()
  const api = fakeAscUpload({ fileSize: bytes.length })
  let attempts = 0
  await expect(
    uploadToAppStore({
      ...options,
      async fetch(url, init) {
        if (new URL(url).hostname === "uploads.example.test" && new URL(url).pathname === "/0") {
          attempts++
          throw new Error(`Could not upload to ${url}`)
        }
        return api.fetch(url, init)
      },
    }),
  ).rejects.toThrow(/^IPA part upload failed\.$/)
  expect(attempts).toBe(5)
  expect(delays).toEqual([1000, 2000, 4000, 8000])
  expect(api.calls.some(({ label }) => label.startsWith("PATCH"))).toBe(false)
})

test("processing wait honors the configured deadline and identifies the upload", async () => {
  const { options, bytes } = await fixture()
  const api = fakeAscUpload({ fileSize: bytes.length, states: [{ state: "PROCESSING" }] })
  await expect(uploadToAppStore({ ...options, fetch: api.fetch, sleep: Bun.sleep, waitTimeoutMs: 20 })).rejects.toThrow(
    "Timed out waiting for App Store Connect build upload upload-id to finish processing.",
  )
})

test.each(["network", "http"] as const)(
  "reconciles an ambiguous %s commit once with no wait",
  async (ambiguousCommit) => {
    const { options, bytes } = await fixture()
    const api = fakeAscUpload({ fileSize: bytes.length, ambiguousCommit, states: [{ state: "PROCESSING" }] })
    expect(await uploadToAppStore({ ...options, fetch: api.fetch, wait: false })).toEqual({ uploadId: "upload-id" })
    expect(api.calls.slice(-2).map(({ label }) => label)).toEqual([
      "PATCH /v1/buildUploadFiles/file-id",
      "GET /v1/buildUploads/upload-id",
    ])
  },
)

test("reports the descriptions from Apple's failed state and redacts secrets", async () => {
  const { options, bytes, warnings } = await fixture()
  const api = fakeAscUpload({
    fileSize: bytes.length,
    states: [
      {
        state: "FAILED",
        errors: [{ description: "Invalid SDK" }, { description: `Invalid signature ${p8.toString()}` }],
        warnings: [{ description: "Missing symbols" }],
      },
    ],
  })
  await expect(uploadToAppStore({ ...options, fetch: api.fetch })).rejects.toThrow(
    "App Store Connect build upload upload-id failed.\nInvalid SDK\nInvalid signature [redacted]",
  )
  expect(warnings).toContain("Missing symbols")
})

test.each([
  { appIds: [], error: "No App Store Connect app matches bundle ID com.example.ios." },
  { appIds: ["first", "second"], error: "Multiple App Store Connect apps match bundle ID com.example.ios." },
])("rejects an ambiguous or missing app ($appIds)", async ({ appIds, error }) => {
  const { options, bytes } = await fixture()
  const api = fakeAscUpload({ fileSize: bytes.length, appIds })
  await expect(uploadToAppStore({ ...options, fetch: api.fetch })).rejects.toThrow(error)
  expect(api.calls.map(({ label }) => label)).toEqual(["GET /v1/apps"])
})

test.each([
  { at: "POST /v1/buildUploads", status: 404, mac: true, xcrun: true, fallback: true },
  { at: "POST /v1/buildUploads", status: 403, mac: true, xcrun: true, fallback: true },
  { at: "POST /v1/buildUploads", status: 405, mac: true, xcrun: true, fallback: true },
  { at: "POST /v1/buildUploads", status: 500, mac: true, xcrun: true, fallback: false },
  { at: "POST /v1/buildUploads", status: 404, mac: false, xcrun: true, fallback: false },
  { at: "POST /v1/buildUploads", status: 404, mac: true, xcrun: false, fallback: false },
  { at: "GET /v1/apps", status: 404, mac: true, xcrun: true, fallback: false },
  { at: "POST /v1/buildUploadFiles", status: 404, mac: true, xcrun: true, fallback: false },
  { at: "PUT /0", status: 404, mac: true, xcrun: true, fallback: false },
  { at: "PATCH /v1/buildUploadFiles/file-id", status: 404, mac: true, xcrun: true, fallback: false },
])("restricts altool fallback ($at $status mac=$mac xcrun=$xcrun)", async ({ at, status, mac, xcrun, fallback }) => {
  const { options, bytes } = await fixture()
  const api = fakeAscUpload({ fileSize: bytes.length, failAt: at, failureStatus: status })
  let spawned = 0
  const spawn: SigningSpawn = (argv) => {
    spawned++
    expect(argv.slice(0, 3)).toEqual(["xcrun", "altool", "--upload-app"])
    return {
      exited: Promise.resolve(0),
      stdout: new Blob(['{"delivery-uuid":"fallback"}']).stream(),
      stderr: new Blob().stream(),
    }
  }
  const upload = uploadToAppStore({
    ...options,
    fetch: api.fetch,
    platform: mac ? "darwin" : "linux",
    which: () => (xcrun ? "/usr/bin/xcrun" : null),
    spawn,
  })
  if (fallback) await expect(upload).resolves.toEqual({ deliveryId: "fallback" })
  else await expect(upload).rejects.toThrow(at.startsWith("PUT") ? "HTTP 404" : "Unavailable")
  expect(spawned).toBe(fallback ? 1 : 0)
})

test("reads XML and binary plists with the portable parser and from the IPA", async () => {
  const xml = Buffer.from(xmlPlist("com.example.ios", "1.2.3", "45.2"))
  // plistlib binary fixture with an integer build number and a UTF-16 version string.
  const binary = Buffer.from(
    "YnBsaXN0MDDWAQIDBAUGBwgJCgsMXxASQ0ZCdW5kbGVJZGVudGlmaWVyXxAaQ0ZCdW5kbGVTaG9ydFZlcnNpb25TdHJpbmdfEA9DRkJ1bmRsZVZlcnNpb25fEBFEVFBsYXRmb3JtVmVyc2lvbldEVFhjb2RlVU90aGVyXxAPY29tLmV4YW1wbGUuaW9zZQAxAC4AMgAuAOkQLVQyNS45EQo8oQ3RDg9XSWdub3JlZAgIFSpHWW11e42Ymp+ipKevAAAAAAAAAQEAAAAAAAAAEAAAAAAAAAAAAAAAAAAAALA=",
    "base64",
  )
  for (const [plist, version, buildNumber] of [
    [xml, "1.2.3", "45.2"],
    [binary, "1.2.é", "45"],
  ] as const) {
    const expected = { bundleId: "com.example.ios", version, buildNumber, xcodeVersion: "26.2" }
    expect(parseIpaPlist(plist)).toEqual(expected)
    expect(await readIpaMetadata(artifact(ipaBytes(plist)).ipa)).toEqual(expected)
  }
  expect(parseIpaPlist(Buffer.from(xmlPlist("com.example.ios", "1.0", "45", ""))).xcodeVersion).toBe("26.2")
})

test("warns about the Xcode version before uploading, using recorded Xcode before IPA metadata", async () => {
  const { options, bytes, warnings } = await fixture(xmlPlist("com.example.ios", "1.0", "45", "1400"))
  const api = fakeAscUpload({ fileSize: bytes.length })
  for (const xcodeVersion of [undefined, "Xcode 15.4"]) {
    const expected = xcodeVersion ?? "Xcode 14.0"
    await expect(
      uploadToAppStore({
        ...options,
        xcodeVersion,
        fetch(url, init) {
          expect(warnings.at(-1)).toContain(`Found ${expected}.`)
          return api.fetch(url, init)
        },
      }),
    ).resolves.toEqual({ uploadId: "upload-id" })
  }
})
