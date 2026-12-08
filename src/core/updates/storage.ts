import { randomUUID } from "node:crypto"
import { mkdir, rename, rm } from "node:fs/promises"
import { dirname, isAbsolute, join, resolve } from "node:path"
import type { ShipdeckConfig } from "../config"

export interface UpdateStorage {
  put(key: string, data: Uint8Array | string, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array | undefined>
  exists(key: string): Promise<boolean>
  url(key: string): string
  /** Optional streaming read with the stored MIME type. */
  openAsset?(key: string): Promise<{ body: ReadableStream; contentType: string } | undefined>
}

type UpdatesConfig = NonNullable<ShipdeckConfig["updates"]>
type S3Settings = Omit<Extract<UpdatesConfig["storage"], { type: "s3" }>, "type">

function keySegments(key: string): string[] {
  const segments = key.split("/")
  if (
    isAbsolute(key) ||
    key.includes("..") ||
    key.includes("\\") ||
    key.includes("\0") ||
    segments.some((segment) => segment === "" || segment === ".")
  ) {
    throw new Error(`Invalid update storage key: ${key}`)
  }
  return segments
}

function publicObjectUrl(publicUrl: string, key: string): string {
  return `${publicUrl.replace(/\/+$/, "")}/${keySegments(key).map(encodeURIComponent).join("/")}`
}

/** Store objects on disk and publish each complete write with an atomic rename. */
export function folderStorage(path: string, publicUrl: string): UpdateStorage {
  const root = resolve(path)
  const localPath = (key: string) => join(root, ...keySegments(key))
  const file = (key: string) => Bun.file(localPath(key))

  async function write(key: string, data: Uint8Array | string): Promise<void> {
    const path = localPath(key)
    await mkdir(dirname(path), { recursive: true })
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await Bun.write(temporary, data)
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  return {
    async put(key, data, contentType) {
      if (/^assets\/[a-f0-9]{64}$/.test(key)) await write(assetTypeKey(key), contentType)
      await write(key, data)
    },
    async get(key) {
      const object = file(key)
      return (await object.exists()) ? object.bytes() : undefined
    },
    exists: (key) => file(key).exists(),
    url: (key) => publicObjectUrl(publicUrl, key),
    async openAsset(key) {
      const object = file(key)
      if (!(await object.exists())) return undefined
      const type = file(assetTypeKey(key))
      const contentType = (await type.exists()) ? await type.text() : object.type
      return { body: object.stream(), contentType }
    },
  }
}

/** Store objects in S3 with Bun's AWS environment credentials and serve them through ShipDeck. */
export function s3Storage(
  { bucket, region, endpoint, prefix }: S3Settings,
  publicUrl: string,
  credentials?: S3Credentials,
): UpdateStorage {
  const client = new Bun.S3Client({
    ...credentials,
    bucket,
    region: region ?? credentials?.region,
    endpoint: endpoint ?? credentials?.endpoint,
  })
  const directory = prefix?.replace(/^\/+|\/+$/g, "") || ""
  if (directory) keySegments(directory)
  const file = (key: string) => {
    const name = keySegments(key).join("/")
    return client.file(directory ? `${directory}/${name}` : name)
  }

  return {
    async put(key, data, contentType) {
      await file(key).write(data, { type: contentType })
    },
    async get(key) {
      const object = file(key)
      return (await object.exists()) ? object.bytes() : undefined
    },
    exists: (key) => file(key).exists(),
    url: (key) => publicObjectUrl(publicUrl, key),
    async openAsset(key) {
      const object = file(key)
      if (!(await object.exists())) return undefined
      const { type } = await object.stat()
      return { body: object.stream(), contentType: type || "application/octet-stream" }
    },
  }
}

/** Open the configured backend using the public base URL of the update server. */
export function openStorage(
  config: ShipdeckConfig["updates"],
  root = process.cwd(),
  credentials?: S3Credentials,
): UpdateStorage {
  if (!config) throw new Error("Updates storage is not configured")
  const { url } = config
  const storage = storageSettings(config.storage)
  return storage.type === "folder"
    ? folderStorage(resolve(root, storage.path), url)
    : s3Storage(storage, url, credentials)
}

export type S3Credentials = Pick<
  Bun.S3Options,
  "accessKeyId" | "secretAccessKey" | "sessionToken" | "region" | "endpoint"
>

export function storageSettings(storage: UpdatesConfig["storage"]) {
  if (typeof storage !== "string") return storage
  if (storage.startsWith("folder:")) return { type: "folder" as const, path: storage.slice("folder:".length) }
  const url = new URL(storage)
  return { type: "s3" as const, bucket: url.hostname, prefix: url.pathname }
}

/** Hash-only asset keys need a separate MIME type for HTTP serving. */
export function assetTypeKey(assetKey: string): string {
  return `asset-types/${assetKey.slice("assets/".length)}`
}
