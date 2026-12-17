import { createHash, randomUUID } from "node:crypto"
import { existsSync, realpathSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { z } from "zod"
import { resolveProfile, type ShipdeckConfig } from "../config"
import { detectFramework } from "../frameworks/detect"
import { type Actor, type BlockedPublish, frameworkSupportsUpdates, type Os, type Update } from "../model"
import { notify, notifyTargets } from "../notify"
import { vaultDir } from "../paths"
import { expoExecutable, readExpoConfig } from "../project"
import { openStore, type Store } from "../store"
import { openVault } from "../vault"
import { baselinePath, checkPublish, projectFingerprint, readBaseline } from "./fingerprint"
import { publishUpdate } from "./publish"
import { openStorage, storageSettings } from "./storage"

export const updateChannel = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/
export const localPublisher: Actor = { kind: "human", name: "you" }

/** Channel names are local to a project, even when multiple projects share the machine database. */
export function openUpdateStore(root: string): Store {
  return openStore(join(root, ".shipdeck", "updates.db"))
}

/** Machine-wide S3 credentials can live under updates/s3.json in the vault or in the AWS environment. */
export async function projectUpdateStorage(root: string, updates: ShipdeckConfig["updates"]) {
  if (!updates) throw new Error("Updates storage is not configured in shipdeck.json")
  const dir = vaultDir()
  if (storageSettings(updates.storage).type !== "s3" || !existsSync(join(dir, "updates", "s3.json.age")))
    return openStorage(updates, root)
  try {
    const vault = await openVault(dir)
    const credentials = z
      .object({
        accessKeyId: z.string().min(1),
        secretAccessKey: z.string().min(1),
        sessionToken: z.string().optional(),
        region: z.string().optional(),
        endpoint: z.string().optional(),
      })
      .parse(JSON.parse(await vault.getText("updates", "s3.json")))
    return openStorage(updates, root, credentials)
  } catch {
    throw new Error("Could not load S3 credentials from the ShipDeck vault")
  }
}

const runtimeSetting = z.union([z.string().min(1), z.object({ policy: z.string() })]).optional()
const platformConfig = z.object({ runtimeVersion: runtimeSetting, version: z.string().optional() }).optional()
const expoConfig = z.object({
  version: z.string().optional(),
  sdkVersion: z.string().optional(),
  runtimeVersion: runtimeSetting,
  ios: platformConfig,
  android: platformConfig,
})

function runtimeFor(config: z.infer<typeof expoConfig>, platform: Os): string {
  const runtime = config[platform]?.runtimeVersion ?? config.runtimeVersion
  if (typeof runtime === "string") return runtime
  if (runtime?.policy === "sdkVersion" && config.sdkVersion) return `exposdk:${config.sdkVersion}`
  if (runtime?.policy === "appVersion") return config[platform]?.version ?? config.version ?? "1.0.0"
  throw new Error(`Set an explicit Expo runtimeVersion or use the appVersion policy for ${platform} updates`)
}

export type PublishResult = { update: Update } | { blocked: BlockedPublish }

/** Export and check every selected platform before writing anything to the update backend. */
export async function publishProjectUpdate({
  root,
  config,
  store,
  buildStore,
  channel,
  message = "OTA update",
  platform = "all",
}: {
  root: string
  config: ShipdeckConfig
  store: Store
  buildStore: Store
  channel: string
  message?: string
  platform?: Os | "all"
}): Promise<PublishResult> {
  if (!frameworkSupportsUpdates(config.framework ?? detectFramework(root)))
    throw new Error("ShipDeck OTA updates require an Expo project.")
  if (!updateChannel.test(channel)) throw new Error("Invalid update channel")
  if (!config.updates) throw new Error("Updates storage is not configured in shipdeck.json")
  const platforms: Os[] = platform === "all" ? ["ios", "android"] : [platform]
  const canonical = realpathSync(root)
  const successful = buildStore
    .listBuilds(-1)
    .filter(
      (build) =>
        build.state === "ok" &&
        (build.projectRoot === canonical ||
          (build.projectRoot === undefined && existsSync(baselinePath(root, build.id)))),
    )
    .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt) || b.id - a.id)
  const baselines = await Promise.all(
    platforms.map(async (os) => {
      const build = successful.find((entry) => entry.os === os)
      const baseline = build && (await readBaseline(root, build.id))
      if (!build || !baseline)
        throw new Error(
          `No saved fingerprint for the newest successful ${os} build. Run a new build with @expo/fingerprint installed.`,
        )
      return { build, baseline }
    }),
  )
  const latest = successful.find(({ os }) => platforms.includes(os))
  const profile =
    latest && Object.hasOwn(config.profiles, latest.profile) ? resolveProfile(config, latest.profile) : undefined
  const env = { ...process.env, ...profile?.env, CI: "1" }
  const distDir = join(root, ".shipdeck", "export", randomUUID())
  const expo = expoExecutable(root)
  if (!existsSync(expo)) throw new Error("Install the project's Expo CLI before exporting")
  const app = expoConfig.parse(await readExpoConfig(root, env))
  const [runtimeVersion, ...otherRuntimes] = platforms.map((os) => runtimeFor(app, os))
  if (!runtimeVersion || otherRuntimes.some((runtime) => runtime !== runtimeVersion))
    throw new Error("Expo runtime versions differ by platform. Publish each platform separately.")

  await mkdir(distDir, { recursive: true })
  const platformArgs = platforms.flatMap((os) => ["--platform", os])
  const child = Bun.spawn([expo, "export", ...platformArgs, "--output-dir", distDir], {
    cwd: root,
    env,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    timeout: 15 * 60_000,
    killSignal: "SIGKILL",
  })
  const code = await child.exited
  if (code !== 0) throw new Error(`Expo export exited with status ${code}`)

  const fingerprints = new Map<Os | undefined, Awaited<ReturnType<typeof projectFingerprint>>>()
  for (const { build, baseline } of baselines) {
    if (baseline.platform && baseline.platform !== build.os)
      throw new Error("Build fingerprint platform does not match")
    let current = fingerprints.get(baseline.platform)
    if (!current) {
      current = await projectFingerprint(root, undefined, { env, platform: baseline.platform })
      fingerprints.set(baseline.platform, current)
    }
    const blocked = await checkPublish({ root, channel, runtimeVersion, baseline, current })
    if (blocked) {
      // Serving signs the manifest on request. A blocked export never creates a manifest.
      blocked.steps = blocked.steps.map((step) =>
        step.name === "Manifest signed with update key" ? { ...step, state: "queued", note: "skipped" } : step,
      )
      return { blocked }
    }
  }
  const storage = await projectUpdateStorage(root, config.updates)
  const hashes = [...fingerprints.values()].map(({ hash }) => hash)
  const fingerprint =
    hashes.length === 1 ? (hashes[0] ?? "") : createHash("sha256").update(JSON.stringify(hashes)).digest("hex")
  const update = await publishUpdate({
    distDir,
    channel,
    runtimeVersion,
    message,
    by: localPublisher,
    fingerprint,
    platforms,
    storage,
    store,
  })
  await notify("update.published", update, notifyTargets(config.notify)).catch(() => {})
  return { update }
}
