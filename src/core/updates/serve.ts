import { createHash, createPrivateKey, randomUUID, sign } from "node:crypto"
import type { Update } from "../model"
import type { Store } from "../store"
import type { Vault } from "../vault"
import { manifestKey, previousUpdate, type UpdateManifests } from "./publish"
import { assetTypeKey, type UpdateStorage } from "./storage"

export interface UpdatesSigningKey {
  keyId: string
  pem: string
}

interface UpdatesHandlerOptions {
  store: Store
  storage: UpdateStorage
  signingKey?: UpdatesSigningKey
  basePath?: string
}

/** Load the RSA private key identified by the project's updates.codeSigning.keyId. */
export async function loadUpdatesSigningKey(vault: Vault, keyId: string): Promise<UpdatesSigningKey> {
  return { keyId, pem: await vault.getText("updates", `${keyId}.pem`) }
}

function createSigner({ pem, keyId }: UpdatesSigningKey): (body: string) => string {
  const key = createPrivateKey(pem)
  if (key.asymmetricKeyType !== "rsa") throw new Error("Expo Updates requires an RSA signing key")
  if (!/^[\x20-\x7e]+$/.test(keyId)) throw new Error("Invalid Expo Updates signing key ID")
  return (body) =>
    `sig="${sign("RSA-SHA256", Buffer.from(body), key).toString("base64")}", keyid=${JSON.stringify(keyId)}`
}

/** Expo v1 sends a named JSON part with CRLF framing and signs the bytes of the part body. */
function multipart(name: "manifest" | "directive", body: string, signature?: string): Response {
  const boundary = randomUUID()
  const lines = [`--${boundary}`, `content-disposition: form-data; name="${name}"`, "content-type: application/json"]
  if (signature) lines.push(`expo-signature: ${signature}`)
  lines.push("", body, `--${boundary}--`, "")
  return new Response(lines.join("\r\n"), {
    headers: {
      "content-type": `multipart/mixed; boundary=${boundary}`,
      "expo-protocol-version": "1",
      "expo-sfv-version": "0",
      "cache-control": "private, max-age=0",
    },
  })
}

/** This server offers multipart/mixed, including to clients that omit Accept. */
function acceptsMultipart(accept: string | null): boolean {
  if (accept === null) return true
  const ranges = ["*/*", "multipart/*", "multipart/mixed"]
  let specificity = -1
  let quality = 0
  for (const item of accept.toLowerCase().split(",")) {
    const [type, ...params] = item.split(";").map((part) => part.trim())
    const rank = ranges.indexOf(type ?? "")
    if (rank < 0 || rank < specificity) continue
    const weight = Number(params.find((param) => param.startsWith("q="))?.slice(2) ?? 1)
    quality = rank === specificity ? Math.max(quality, weight) : weight
    specificity = rank
  }
  return quality > 0 && quality <= 1
}

function inRollout(deviceId: string | null, updateId: string, percent: number): boolean {
  if (percent >= 100) return true
  if (!deviceId || percent <= 0) return false
  const hash = createHash("sha256").update(deviceId).update(updateId).digest("hex")
  return BigInt(`0x${hash}`) % 100n < BigInt(Math.trunc(percent))
}

/** Both backends stream immutable assets through the configured public server URL. */
async function serveAsset(storage: UpdateStorage, key: string): Promise<Response> {
  const asset = storage.openAsset ? await storage.openAsset(key) : await readAsset(storage, key)
  if (!asset) return new Response("Asset not found", { status: 404 })
  return new Response(asset.body, {
    headers: {
      "content-type": asset.contentType,
      "cache-control": "public, max-age=31536000, immutable",
    },
  })
}

async function readAsset(storage: UpdateStorage, key: string) {
  const bytes = await storage.get(key)
  if (!bytes) return undefined
  const type = await storage.get(assetTypeKey(key))
  return {
    body: new Uint8Array(bytes),
    contentType: type ? new TextDecoder().decode(type) : "application/octet-stream",
  }
}

/** Serve Expo protocol v1 manifests, directives, and immutable update assets. */
export function createUpdatesHandler({ store, storage, signingKey, basePath }: UpdatesHandlerOptions) {
  const signer = signingKey && createSigner(signingKey)

  return async (req: Request): Promise<Response> => {
    const pathname = new URL(req.url).pathname
    const path = basePath && pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : pathname
    const asset = /^\/assets\/[a-f0-9]{64}$/.test(path)
    if (!asset && path !== "/manifest" && path !== "/api/manifest") return new Response(null, { status: 404 })
    if (req.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET" } })
    if (asset) return serveAsset(storage, path.slice(1))

    const platform = req.headers.get("expo-platform")
    if (platform !== "ios" && platform !== "android") {
      return new Response("expo-platform must be ios or android", { status: 400 })
    }
    const runtime = req.headers.get("expo-runtime-version")
    if (!runtime) return new Response("expo-runtime-version is required", { status: 400 })
    const protocol = req.headers.get("expo-protocol-version")
    if (protocol !== null && protocol !== "0" && protocol !== "1") {
      return new Response("Unsupported Expo protocol version", { status: 406 })
    }
    if (!acceptsMultipart(req.headers.get("accept"))) return new Response(null, { status: 406 })

    const signPart = req.headers.has("expo-expect-signature") ? signer : undefined
    function unavailable(): Response {
      if (protocol !== "1") return new Response("No update available", { status: 404 })
      const body = JSON.stringify({ type: "noUpdateAvailable" })
      return multipart("directive", body, signPart?.(body))
    }

    const channelName = req.headers.get("expo-channel-name") ?? "production"
    const channel = store.listChannels().find(({ name }) => name === channelName)
    if (!channel?.updateId) return unavailable()
    const matches = (update: Update) => update.runtimeVersion === runtime && update.platforms.includes(platform)
    const active = store.listUpdates().find(({ id }) => id === channel.updateId)
    if (!active) return unavailable()
    const head = matches(active) ? active : previousUpdate(store, active, matches)
    if (!head) return unavailable()

    const deviceId = req.headers.get("eas-client-id")
    const percent = head === active ? channel.rolloutPercent : head.rolloutPercent
    const update = inRollout(deviceId, head.id, percent) ? head : previousUpdate(store, head, matches)
    if (!update) return unavailable()
    const stored = await storage.get(manifestKey(update.id))
    if (!stored) return unavailable()
    const manifests = JSON.parse(new TextDecoder().decode(stored)) as UpdateManifests
    const manifest = manifests[platform]
    if (!manifest) return unavailable()

    // The client evaluates its expo-current-update-id after receiving the manifest.
    const body = JSON.stringify(manifest)
    const response = multipart("manifest", body, signPart?.(body))
    if (deviceId) store.recordFetch(update.id, deviceId)
    return response
  }
}

/** Start the Expo Updates HTTP server. */
export function serveUpdates({ port, host, ...options }: UpdatesHandlerOptions & { port: number; host?: string }) {
  return Bun.serve({ port, hostname: host, fetch: createUpdatesHandler(options) })
}
