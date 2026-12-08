import { createHash, randomUUID } from "node:crypto"
import { realpath } from "node:fs/promises"
import { isAbsolute, join, relative, sep } from "node:path"
import { z } from "zod"
import type { Actor, Os, Update } from "../model"
import type { Store } from "../store"
import { assetTypeKey, type UpdateStorage } from "./storage"

const platforms = ["ios", "android"] as const
const exportMetadata = z.object({ fileMetadata: z.record(z.string(), z.unknown()) })
const platformMetadata = z.object({
  bundle: z.string().min(1),
  assets: z.array(z.object({ path: z.string().min(1), ext: z.string().regex(/^\.?[a-z0-9]+$/i) })),
})

interface ManifestAsset {
  hash: string
  key: string
  contentType: string
  fileExtension?: string
  url: string
}

interface ExportAsset extends Omit<ManifestAsset, "url" | "fileExtension"> {
  fileExtension: string
  storageKey: string
  data: Uint8Array
}

interface PlatformExport {
  launchAsset: ExportAsset
  assets: ExportAsset[]
}

export interface UpdateManifest {
  id: string
  createdAt: string
  runtimeVersion: string
  launchAsset: ManifestAsset
  assets: ManifestAsset[]
  metadata: Record<string, string>
  extra: { expoClient?: Record<string, unknown> }
}

export type UpdateManifests = Partial<Record<Os, UpdateManifest>>

/** A publish groups its platform-specific manifests at a single storage key. */
export function manifestKey(updateId: string): string {
  return `updates/${updateId}/manifest.json`
}

async function readAsset(root: string, path: string, extension?: string): Promise<ExportAsset> {
  if (isAbsolute(path)) throw new Error(`Expo export path must be relative: ${path}`)
  const absolutePath = await realpath(join(root, path))
  const fromRoot = relative(root, absolutePath)
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error(`Expo export path is outside the export directory: ${path}`)
  }
  const data = await Bun.file(absolutePath).bytes()
  const sha256 = createHash("sha256").update(data).digest()
  const ext = extension?.replace(/^\./, "").toLowerCase()
  return {
    hash: sha256.toString("base64url"),
    // Expo's reference server uses MD5 hex for the client asset key.
    key: createHash("md5").update(data).digest("hex"),
    storageKey: `assets/${sha256.toString("hex")}`,
    contentType: ext
      ? Bun.file(`asset.${ext}`).type.split(";")[0] || "application/octet-stream"
      : "application/javascript",
    fileExtension: ext ? `.${ext}` : ".bundle",
    data,
  }
}

/** Read native platforms from Expo export metadata and hash the referenced file bytes. */
export async function readExport(distDir: string): Promise<Partial<Record<Os, PlatformExport>>> {
  const root = await realpath(distDir)
  const { fileMetadata } = exportMetadata.parse(await Bun.file(join(root, "metadata.json")).json())
  const result: Partial<Record<Os, PlatformExport>> = {}
  for (const platform of platforms) {
    if (!Object.hasOwn(fileMetadata, platform)) continue
    const { bundle, assets } = platformMetadata.parse(fileMetadata[platform])
    const launchAsset = await readAsset(root, bundle)
    const exportedAssets: ExportAsset[] = []
    for (const { path, ext } of assets) exportedAssets.push(await readAsset(root, path, ext))
    result[platform] = { launchAsset, assets: exportedAssets }
  }
  return result
}

interface PublishOptions {
  distDir: string
  channel: string
  runtimeVersion: string
  message: string
  by: Actor
  fingerprint: string
  platforms?: readonly Os[]
  storage: UpdateStorage
  store: Store
  now?: number
  expoClient?: Record<string, unknown>
}

async function uploadAsset(storage: UpdateStorage, asset: ExportAsset): Promise<void> {
  if (await storage.exists(asset.storageKey)) return
  if (!storage.openAsset) await storage.put(assetTypeKey(asset.storageKey), asset.contentType, "text/plain")
  await storage.put(asset.storageKey, asset.data, asset.contentType)
}

function manifestAsset(storage: UpdateStorage, asset: ExportAsset, launch = false): ManifestAsset {
  const { hash, key, contentType, fileExtension, storageKey } = asset
  return { hash, key, contentType, url: storage.url(storageKey), ...(launch ? {} : { fileExtension }) }
}

const pendingPublishes = new WeakMap<Store, Promise<Update>>()

/** Publish immutable assets and Expo v1 manifests before making the update visible in SQLite. */
export async function publishUpdate(options: PublishOptions): Promise<Update> {
  const exported = await readExport(options.distDir)
  const selected = [...new Set(options.platforms ?? platforms.filter((platform) => exported[platform]))].map(
    (platform) => {
      const files = exported[platform]
      if (!files) throw new Error(`Expo export has no ${platform} bundle`)
      return { platform, ...files }
    },
  )
  if (!selected.length) throw new Error("No native platforms selected for publishing")

  // Serialize publication through the same store, including the final channel change.
  const { store } = options
  const previous = pendingPublishes.get(store)
  const pending = (async () => {
    await previous?.catch(() => undefined)
    return publishFiles(options, selected)
  })()
  pendingPublishes.set(store, pending)
  try {
    return await pending
  } finally {
    if (pendingPublishes.get(store) === pending) pendingPublishes.delete(store)
  }
}

async function publishFiles(
  { channel, runtimeVersion, message, by, fingerprint, storage, store, now, expoClient }: PublishOptions,
  selected: (PlatformExport & { platform: Os })[],
): Promise<Update> {
  const id = randomUUID()
  const latest = store.listUpdates().find((update) => update.channel === channel)
  // Distinguish publishes even when the clock returns the same millisecond.
  const createdAt = Math.max(now ?? Date.now(), latest ? latest.createdAt + 1 : -Infinity)
  const timestamp = new Date(createdAt).toISOString()
  const manifests: UpdateManifests = {}
  const uploaded = new Set<string>()
  for (const [index, { platform, launchAsset, assets }] of selected.entries()) {
    for (const asset of [launchAsset, ...assets]) {
      if (uploaded.has(asset.storageKey)) continue
      await uploadAsset(storage, asset)
      uploaded.add(asset.storageKey)
    }
    manifests[platform] = {
      id: index === 0 ? id : randomUUID(),
      createdAt: timestamp,
      runtimeVersion,
      launchAsset: manifestAsset(storage, launchAsset, true),
      assets: assets.map((asset) => manifestAsset(storage, asset)),
      metadata: {},
      extra: expoClient ? { expoClient } : {},
    }
  }
  await storage.put(manifestKey(id), JSON.stringify(manifests), "application/json")

  return store.transaction(() => {
    const newest = store.listUpdates().find((update) => update.channel === channel)
    if (newest && newest.createdAt >= createdAt) throw new Error("Channel advanced during publish. Retry the update.")
    const current = store.listChannels().find(({ name }) => name === channel)
    const rolloutPercent = current?.rolloutPercent ?? 100
    const update = store.insertUpdate({
      id,
      channel,
      runtimeVersion,
      message,
      by,
      fingerprint,
      createdAt,
      platforms: selected.map(({ platform }) => platform),
      devices: 0,
      rolloutPercent,
    })
    const target = { updateId: id, runtimeVersion, rolloutPercent }
    if (current) store.updateChannel(channel, { updateId: id, runtimeVersion })
    else store.insertChannel({ name: channel, branch: channel, ...target })
    return update
  })
}

/** Find the newest eligible update earlier than the active one in channel history. */
export function previousUpdate(
  store: Store,
  current: Update,
  matches: (update: Update) => boolean,
): Update | undefined {
  const history = store.listUpdates().filter(({ channel }) => channel === current.channel)
  const index = history.findIndex(({ id }) => id === current.id)
  return index < 0 ? undefined : history.slice(index + 1).find(matches)
}

const ROLLBACK = /^Roll back to ([0-9a-f-]{36})$/

/** The update a rollback copy was made from, or undefined for a normal publish. */
export function rolledBackTo(update: Update): string | undefined {
  return ROLLBACK.exec(update.message)?.[1]
}

/**
 * Roll a channel back to the update before the active one, for the same runtime version.
 *
 * expo-updates keeps whichever update is newest, so only moving the channel pointer would
 * leave devices that already took the bad update on it. Like EAS, this republishes the earlier
 * update's manifests under new ids with a newer timestamp; the assets are already in storage.
 * Rolling back again keeps walking back from the original, not from the copy.
 */
export async function rollback(
  store: Store,
  storage: UpdateStorage,
  channel: string,
  { by, now }: { by: Update["by"]; now?: number },
): Promise<Update> {
  const target = store.listChannels().find(({ name }) => name === channel)
  const updates = store.listUpdates()
  const head = updates.find(({ id }) => id === target?.updateId)
  const origin = head && updates.find(({ id }) => id === (rolledBackTo(head) ?? head.id))
  const previous =
    head &&
    origin &&
    previousUpdate(
      store,
      origin,
      (u) =>
        u.runtimeVersion === origin.runtimeVersion &&
        head.platforms.every((platform) => u.platforms.includes(platform)) &&
        rolledBackTo(u) === undefined,
    )
  if (!target || !head || !previous) {
    throw new Error(`Channel "${channel}" has no previous update to roll back to for this runtime version`)
  }
  const stored = await storage.get(manifestKey(previous.id))
  if (!stored) throw new Error(`The manifests for update ${previous.id} are missing from storage`)
  const earlier = JSON.parse(new TextDecoder().decode(stored)) as UpdateManifests

  const id = randomUUID()
  const createdAt = Math.max(now ?? Date.now(), head.createdAt + 1)
  const manifests: UpdateManifests = {}
  for (const [index, platform] of head.platforms.entries()) {
    const manifest = earlier[platform]
    if (manifest)
      manifests[platform] = {
        ...manifest,
        id: index === 0 ? id : randomUUID(),
        createdAt: new Date(createdAt).toISOString(),
      }
  }
  await storage.put(manifestKey(id), JSON.stringify(manifests), "application/json")
  return store.transaction(() => {
    if (store.listChannels().find(({ name }) => name === channel)?.updateId !== head.id)
      throw new Error("Channel advanced during rollback. Retry the rollback.")
    const update = store.insertUpdate({
      ...previous,
      platforms: head.platforms,
      id,
      message: `Roll back to ${previous.id}`,
      by,
      createdAt,
      devices: 0,
      rolloutPercent: 100,
    })
    store.updateChannel(channel, { updateId: id, runtimeVersion: previous.runtimeVersion, rolloutPercent: 100 })
    return update
  })
}

/** Set the channel's rollout percentage as a whole number between 0 and 100. */
export function setRollout(store: Store, channel: string, percent: number): void {
  if (Number.isNaN(percent)) throw new Error("Rollout percentage must be a number")
  const rolloutPercent = Math.trunc(Math.min(100, Math.max(0, percent)))
  store.transaction(() => {
    const target = store.updateChannel(channel, { rolloutPercent })
    if (!target) throw new Error(`Unknown update channel "${channel}"`)
    if (target.updateId) store.updateUpdate(target.updateId, { rolloutPercent })
  })
}
