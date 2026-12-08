import { afterEach, beforeEach, expect, test } from "bun:test"
import { createHash, generateKeyPairSync, verify } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openStore, type Store } from "../../../src/core/store"
import {
  manifestKey,
  publishUpdate,
  readExport,
  rollback,
  setRollout,
  type UpdateManifest,
  type UpdateManifests,
} from "../../../src/core/updates/publish"
import { createUpdatesHandler } from "../../../src/core/updates/serve"
import { openStorage, type UpdateStorage } from "../../../src/core/updates/storage"

const publicUrl = "https://ota.example.com"
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
  "base64",
)
const iosBundle = "console.log('ios export')"
const asset = { path: "assets/shared", ext: "png" }
const metadata = {
  fileMetadata: {
    ios: { bundle: "_expo/static/js/ios/bundle.hbc", assets: [asset] },
    android: { bundle: "_expo/static/js/android/bundle.hbc", assets: [asset] },
  },
}

let root: string
let distDir: string
let store: Store
let storage: UpdateStorage
let handler: ReturnType<typeof createUpdatesHandler>

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "shipdeck-updates-"))
  distDir = join(root, "dist")
  store = openStore(":memory:")
  storage = openStorage({ storage: { type: "folder", path: join(root, "storage") }, url: publicUrl })
  handler = createUpdatesHandler({ store, storage })
  await Promise.all([
    Bun.write(join(distDir, "metadata.json"), JSON.stringify(metadata)),
    Bun.write(join(distDir, metadata.fileMetadata.ios.bundle), iosBundle),
    Bun.write(join(distDir, metadata.fileMetadata.android.bundle), "console.log('android export')"),
    Bun.write(join(distDir, asset.path), png),
  ])
})

afterEach(async () => {
  store.close()
  await rm(root, { recursive: true, force: true })
})

function request(headers?: Record<string, string>, path = "/manifest"): Request {
  return new Request(publicUrl + path, {
    headers: { "expo-platform": "ios", "expo-runtime-version": "1.0", "expo-protocol-version": "1", ...headers },
  })
}

async function part(response: Response, name = "manifest") {
  expect(response.status).toBe(200)
  expect(response.headers.get("expo-protocol-version")).toBe("1")
  expect(response.headers.get("expo-sfv-version")).toBe("0")
  expect(response.headers.get("cache-control")).toBe("private, max-age=0")
  const boundary = /^multipart\/mixed; boundary=([\w-]+)$/.exec(response.headers.get("content-type") ?? "")?.[1]
  expect(boundary).toBeDefined()
  const [preamble, mimePart, closing] = (await response.text()).split(`--${boundary}`)
  expect(preamble).toBe("")
  expect(closing).toBe("--\r\n")
  const [headers, body] = (mimePart ?? "").split("\r\n\r\n")
  expect(headers).toStartWith(`\r\ncontent-disposition: form-data; name="${name}"\r\ncontent-type: application/json`)
  expect(body).toEndWith("\r\n")
  return { headers: headers ?? "", body: body?.slice(0, -2) ?? "" }
}

async function getManifest(response: Response): Promise<UpdateManifest> {
  return JSON.parse((await part(response)).body) as UpdateManifest
}

function publish(options: Partial<Parameters<typeof publishUpdate>[0]> = {}) {
  return publishUpdate({
    distDir,
    channel: "production",
    runtimeVersion: "1.0",
    message: "First OTA update",
    by: { kind: "human", name: "Developer" },
    fingerprint: "app-native-fingerprint",
    platforms: ["ios"],
    storage,
    store,
    now: 1_800_000_000_000,
    ...options,
  })
}

test("rejects missing and invalid request headers and unsupported response formats", async () => {
  const missing = new Request(`${publicUrl}/manifest`)
  expect((await handler(missing)).status).toBe(400)
  expect((await handler(request({ "expo-platform": "web" }))).status).toBe(400)
  expect((await handler(request({ "expo-runtime-version": "" }))).status).toBe(400)
  expect((await handler(request({ "expo-protocol-version": "2" }))).status).toBe(406)
  expect((await handler(request({ accept: "application/json" }))).status).toBe(406)
  expect((await handler(request({ accept: "multipart/mixed;q=0, */*" }))).status).toBe(406)
})

test("publishes platform manifests, deduplicates assets, and streams them with the stored MIME type", async () => {
  const exported = await readExport(distDir)
  expect(exported.ios?.launchAsset.fileExtension).toBe(".bundle")
  expect(exported.ios?.assets[0]?.fileExtension).toBe(".png")
  const keys: string[] = []
  const countedStorage: UpdateStorage = {
    ...storage,
    async put(key, data, type) {
      keys.push(key)
      await storage.put(key, data, type)
    },
  }
  const update = await publish({
    platforms: ["ios", "android"],
    expoClient: { name: "Example" },
    storage: countedStorage,
  })
  expect(store.listChannels()).toEqual([
    { name: "production", branch: "production", updateId: update.id, runtimeVersion: "1.0", rolloutPercent: 100 },
  ])
  expect(keys.filter((key) => key.startsWith("assets/"))).toHaveLength(3)
  expect(keys).toContain(manifestKey(update.id))
  keys.length = 0
  await publish({ platforms: ["ios", "android"], expoClient: { name: "Example" }, storage: countedStorage })
  expect(keys.filter((key) => key.startsWith("assets/"))).toHaveLength(0)

  const manifest = await getManifest(
    await handler(request({ accept: "application/expo+json, multipart/mixed" }, "/api/manifest")),
  )
  const android = await getManifest(await handler(request({ "expo-platform": "android" })))
  const bundleHash = createHash("sha256").update(iosBundle).digest()
  const pngHash = createHash("sha256").update(png).digest()
  expect(manifest).toMatchObject({
    id: store.listChannels()[0]?.updateId,
    createdAt: new Date(update.createdAt + 1).toISOString(),
    runtimeVersion: "1.0",
    launchAsset: {
      url: `${publicUrl}/assets/${bundleHash.toString("hex")}`,
      hash: bundleHash.toString("base64url"),
      key: createHash("md5").update(iosBundle).digest("hex"),
      contentType: "application/javascript",
    },
    assets: [
      {
        url: `${publicUrl}/assets/${pngHash.toString("hex")}`,
        hash: pngHash.toString("base64url"),
        contentType: "image/png",
        fileExtension: ".png",
      },
    ],
    metadata: {},
    extra: { expoClient: { name: "Example" } },
  })
  expect(manifest.launchAsset.fileExtension).toBeUndefined()
  expect(android.id).not.toBe(manifest.id)

  const bundleResponse = await handler(new Request(manifest.launchAsset.url))
  expect(bundleResponse.headers.get("content-type")).toBe("application/javascript")
  expect(await bundleResponse.text()).toBe(iosBundle)
  const pngResponse = await handler(new Request(manifest.assets[0]?.url ?? ""))
  expect(pngResponse.headers.get("content-type")).toBe("image/png")
  expect(Buffer.from(await pngResponse.arrayBuffer())).toEqual(png)
  expect((await handler(request({}, `/assets/${"0".repeat(64)}`))).status).toBe(404)
})

test("uses a v1 directive for unavailable updates and a 404 for legacy requests", async () => {
  const assertUnavailable = async (req: Request) => {
    const directive: unknown = JSON.parse((await part(await handler(req), "directive")).body)
    expect(directive).toEqual({ type: "noUpdateAvailable" })
  }
  await assertUnavailable(request())
  const update = await publish()
  expect((await getManifest(await handler(request({ "expo-protocol-version": "0" })))).id).toBe(update.id)
  await assertUnavailable(request({ "expo-channel-name": "preview" }))
  await assertUnavailable(request({ "expo-platform": "android" }))
  await assertUnavailable(request({ "expo-runtime-version": "0.9" }))
  setRollout(store, "production", -1)
  await assertUnavailable(request({ "eas-client-id": "fresh" }))
  expect((await handler(request({ "expo-protocol-version": "0" }))).status).toBe(404)
  expect(
    (
      await handler(
        new Request(`${publicUrl}/manifest`, {
          headers: { "expo-platform": "ios", "expo-runtime-version": "1.0" },
        }),
      )
    ).status,
  ).toBe(404)
  expect(store.listUpdates()[0]?.devices).toBe(0)
})

test("applies a deterministic device rollout with a compatible fallback and supports rollback", async () => {
  const first = await publish()
  await publish({ runtimeVersion: "other" })
  setRollout(store, "production", 0)
  const newest = await publish()
  expect(newest.rolloutPercent).toBe(0)
  const activeManifest = async (device?: string) =>
    (await getManifest(await handler(request(device ? { "eas-client-id": device } : {})))).id
  expect(await activeManifest("fresh")).toBe(first.id)
  expect(store.listUpdates().find(({ id }) => id === first.id)?.devices).toBe(1)
  setRollout(store, "production", 50.9)
  expect(store.listChannels()[0]?.rolloutPercent).toBe(50)
  expect(await activeManifest()).toBe(first.id)
  const deviceId = "rollout-device"
  const hash = createHash("sha256")
    .update(deviceId + newest.id)
    .digest("hex")
  const expected = BigInt(`0x${hash}`) % 100n < 50n ? newest.id : first.id
  expect(await activeManifest(deviceId)).toBe(expected)
  expect(await activeManifest(deviceId)).toBe(expected)
  setRollout(store, "production", 110)
  expect(await activeManifest()).toBe(newest.id)
  // Rollback republishes the last update for the same runtime (skipping "other") under a new id,
  // newer than the bad one, so devices that already took the bad update move back too.
  const copy = await rollback(store, storage, "production", { by: { kind: "human", name: "maya" } })
  expect(copy.id).not.toBe(first.id)
  expect(copy.message).toBe(`Roll back to ${first.id}`)
  expect(copy.createdAt).toBeGreaterThan(newest.createdAt)
  expect(store.listChannels()[0]).toMatchObject({ updateId: copy.id, rolloutPercent: 100 })
  const served = await getManifest(await handler(request({ "eas-client-id": deviceId })))
  expect(served.id).toBe(copy.id)
  const stored = await storage.get(manifestKey(first.id))
  const original = JSON.parse(new TextDecoder().decode(stored)) as UpdateManifests
  expect(original.ios?.launchAsset).toEqual(served.launchAsset)
  await expect(rollback(store, storage, "production", { by: { kind: "human", name: "maya" } })).rejects.toThrow(
    "no previous update",
  )
})

test("returns a manifest for the current update and counts distinct client IDs", async () => {
  const update = await publish()
  await part(await handler(request()))
  expect(store.listUpdates()[0]?.devices).toBe(0)
  const current = { "expo-current-update-id": update.id, "eas-client-id": "device-a" }
  expect((await getManifest(await handler(request(current)))).id).toBe(update.id)
  await part(await handler(request(current)))
  expect(store.listUpdates()[0]?.devices).toBe(1)
  await part(await handler(request({ "eas-client-id": "device-b" })))
  expect(store.listUpdates()[0]?.devices).toBe(2)
})

test("signs the exact manifest and directive bytes when the client requests a signature", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  await publish()
  const signed = createUpdatesHandler({
    store,
    storage,
    signingKey: { keyId: "root", pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString() },
  })
  const headers = { "expo-expect-signature": 'sig, keyid="root", alg="rsa-v1_5-sha256"' }
  const manifest = await part(await signed(request(headers)))
  const directive = await part(await signed(request({ ...headers, "expo-runtime-version": "missing" })), "directive")
  for (const { headers, body } of [manifest, directive]) {
    const signature = /\r\nexpo-signature: sig="([^"]+)", keyid="root"$/.exec(headers)?.[1]
    expect(signature).toBeDefined()
    expect(verify("RSA-SHA256", Buffer.from(body), publicKey, Buffer.from(signature ?? "", "base64"))).toBe(true)
  }
  expect((await part(await signed(request()))).headers).not.toContain("expo-signature")
})

test("rejects unsafe storage keys and missing platform exports", async () => {
  await expect(storage.put("../outside", "file", "text/plain")).rejects.toThrow("Invalid update storage key")
  await expect(storage.get("/absolute")).rejects.toThrow("Invalid update storage key")
  expect(() => storage.url("assets/a..b")).toThrow("Invalid update storage key")
  await Bun.write(join(distDir, "metadata.json"), JSON.stringify({ fileMetadata: { ios: metadata.fileMetadata.ios } }))
  await expect(publish({ platforms: ["android"] })).rejects.toThrow("no android bundle")
  expect(store.listUpdates()).toEqual([])
  expect(store.listChannels()).toEqual([])
})

test("keeps the previous manifest live if the next publish fails and can retry", async () => {
  const first = await publish()
  const failingStorage: UpdateStorage = {
    ...storage,
    async put(key, data, type) {
      if (key.startsWith("updates/")) throw new Error("Storage write failed")
      await storage.put(key, data, type)
    },
  }
  await expect(publish({ storage: failingStorage })).rejects.toThrow("Storage write failed")
  expect(store.listUpdates().map(({ id }) => id)).toEqual([first.id])
  expect((await getManifest(await handler(request()))).id).toBe(first.id)

  const next = await publish()
  expect((await getManifest(await handler(request()))).id).toBe(next.id)
})

test("keeps serving the other platform after a single-platform publish and rollback", async () => {
  const first = await publish({ platforms: ["ios", "android"] })
  const androidRequest = request({ "expo-platform": "android" })
  const originalAndroid = await getManifest(await handler(androidRequest))
  const second = await publish({ platforms: ["ios"] })
  expect((await getManifest(await handler(request()))).id).toBe(second.id)
  expect((await getManifest(await handler(androidRequest))).id).toBe(originalAndroid.id)

  const copy = await rollback(store, storage, "production", { by: { kind: "human", name: "you" } })
  expect(copy.platforms).toEqual(["ios"])
  expect(copy.message).toBe(`Roll back to ${first.id}`)
  expect((await getManifest(await handler(request()))).id).toBe(copy.id)
  expect((await getManifest(await handler(androidRequest))).id).toBe(originalAndroid.id)
})
