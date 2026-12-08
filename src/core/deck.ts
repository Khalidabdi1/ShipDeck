import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { defaultConfig, readConfig, resolveProfile, type ShipdeckConfig } from "./config"
import { signingMetadata, storeAccountRows } from "./credentials/accounts"
import { credentialRows } from "./credentials/ios"
import { listEnv } from "./env"
import type { ConfigEntry, Deck, Runner } from "./model"
import { notifyTargets } from "./notify"
import { findProjectRoot, readProject } from "./project"
import { commitsSince, lastReleaseTag, pickedByDefault, storeText } from "./releasenotes"
import type { Store } from "./store"
import { storageSettings } from "./updates/storage"

function probe(command: string[]): string | undefined {
  try {
    const result = Bun.spawnSync(command, {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 3000,
      killSignal: "SIGKILL",
    })
    if (result.success) {
      return result.stdout.toString().trim() || result.stderr.toString().trim() || undefined
    }
  } catch {
    // Tools such as Java and Xcode may be absent.
  }
}

function linuxVersion(): string | undefined {
  try {
    const release = readFileSync("/etc/os-release", "utf8")
    return release
      .match(/^VERSION_ID=(.*)$/m)?.[1]
      ?.trim()
      .replace(/^["']|["']$/g, "")
  } catch {
    // Some Linux distributions omit /etc/os-release.
  }
}

/** Highest installed Android platform, e.g. "36" from $ANDROID_HOME/platforms/android-36. */
function latestAndroidPlatform(sdkRoot: string): string | undefined {
  try {
    const levels = readdirSync(join(sdkRoot, "platforms"))
      .map((d) => /^android-(\d+)/.exec(d)?.[1])
      .filter((v): v is string => v !== undefined)
      .map(Number)
    return levels.length ? String(Math.max(...levels)) : undefined
  } catch {
    return undefined
  }
}

/** Disk usage of the volume holding `path`, from `df -k`. */
function diskUsage(path: string): Runner["disk"] {
  const out = probe(["df", "-k", path])?.split("\n")[1]?.trim().split(/\s+/)
  const total = Number(out?.[1])
  const used = Number(out?.[2])
  return Number.isFinite(total) && total > 0 ? { usedBytes: used * 1024, totalBytes: total * 1024 } : undefined
}

/** Inspect the local host. Missing or unresponsive tools leave their versions unset. */
export function probeLocalRunner(): Runner {
  const os = process.platform === "darwin" ? "macos" : "linux"
  const osVersion = os === "macos" ? probe(["sw_vers", "-productVersion"]) : linuxVersion()
  const xcode = os === "macos" ? probe(["xcodebuild", "-version"])?.match(/^Xcode\s+(\S+)/m)?.[1] : undefined
  const jdk = probe(["java", "-version"])?.match(/\bversion\s+"([^"]+)"/)?.[1]
  const node = probe(["node", "--version"])?.replace(/^v/, "")
  const chip =
    os === "macos" ? probe(["sysctl", "-n", "machdep.cpu.brand_string"])?.replace(/^Apple\s+/, "") : undefined
  const cocoapods = os === "macos" ? probe(["pod", "--version"]) : undefined
  const sdkRoot = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
  const androidSdk = sdkRoot ? latestAndroidPlatform(sdkRoot) : undefined
  const disk = diskUsage("/")

  return {
    id: "local",
    kind: "local",
    os,
    osVersion: osVersion ?? "",
    cores: navigator.hardwareConcurrency,
    ...(xcode && { xcode }),
    ...(jdk && { jdk }),
    ...(node && { node }),
    ...(chip && { chip }),
    ...(cocoapods && { cocoapods }),
    ...(androidSdk && { androidSdk }),
    ...(disk && { disk }),
    online: true,
    busy: 0,
  }
}

function configEntries(key: string, value: unknown, source: ConfigEntry["source"]): ConfigEntry[] {
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
    if (entries.length > 0) {
      return entries.flatMap(([child, value]) => configEntries(key ? `${key}.${child}` : child, value, source))
    }
  }
  return [{ key, value: typeof value === "string" ? value : JSON.stringify(value), source }]
}

function projectConfigEntries(config: ShipdeckConfig, source: ConfigEntry["source"]): ConfigEntry[] {
  const { updates, notify, ...settings } = config
  const rows = configEntries("", settings, source).map((entry) =>
    entry.key === "submit.android.serviceAccountKey" ? { ...entry, value: "configured" } : entry,
  )
  if (updates) {
    const storage = storageSettings(updates.storage)
    const value =
      storage.type === "folder"
        ? `folder:${storage.path}`
        : `s3://${storage.bucket}${storage.prefix ? `/${storage.prefix.replace(/^\/+/, "")}` : ""}`
    rows.push({ key: "updates.store", value, source }, { key: "updates.url", value: updates.url, source })
  }
  for (const { kind, events } of notifyTargets(notify)) {
    rows.push({ key: "notify.webhook", value: kind ?? "json", note: events?.join(" / "), source })
  }
  return rows
}

/** Read project settings, using starter profiles before project setup. */
export async function loadConfig(root: string): Promise<{ config: ShipdeckConfig; source: ConfigEntry["source"] }> {
  try {
    return { config: await readConfig(root), source: "shipdeck.json" }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { config: defaultConfig(), source: "default" }
    }
    throw error
  }
}

/** Assemble the snapshot rendered by the TUI from the project, configuration, and store. */
export async function loadDeck({
  cwd,
  store,
  updateStore = store,
  now = Date.now(),
  readAppConfig,
}: {
  cwd: string
  store: Store
  updateStore?: Store
  now?: number
  readAppConfig?: Parameters<typeof readProject>[1]
}): Promise<Deck> {
  const root = findProjectRoot(cwd)
  if (!root) throw new Error(`No Expo project found from ${cwd}`)

  const [project, { config, source }, notes] = await Promise.all([
    readProject(root, readAppConfig),
    loadConfig(root),
    releaseNotes(root),
  ])
  const profiles = Object.keys(config.profiles)
  const builds = store.listBuilds()
  const runners: Runner[] = [
    probeLocalRunner(),
    // Probing over ssh can take seconds; builds and `shipdeck runners check` probe on demand.
    ...config.runners.map(
      (runner): Runner => ({
        id: runner.id,
        host: runner.user ? `${runner.user}@${runner.host}` : runner.host,
        os: runner.os ?? "linux",
        ssh: runner,
        kind: "ssh",
        osVersion: "",
        cores: 0,
        online: false,
        busy: 0,
      }),
    ),
  ]
  for (const runner of runners) {
    runner.busy = store.countRunningBuilds(runner.id)
  }

  const channels = updateStore.listChannels()
  const configuredChannels = config.updates ? new Set(profiles.map((name) => resolveProfile(config, name).channel)) : []
  for (const name of configuredChannels) {
    if (name && !channels.some((channel) => channel.name === name)) {
      channels.push({ name, branch: name, runtimeVersion: "", rolloutPercent: 100 })
    }
  }

  const signing = signingMetadata()
  return {
    project,
    runners,
    builds,
    submissions: store.listSubmissions(),
    ...(notes && { releaseNotes: notes }),
    channels,
    updates: updateStore.listUpdates(),
    credentials: credentialRows(signing),
    storeAccounts: storeAccountRows(signing, config.submit),
    env: listEnv(root, config),
    profiles,
    // The New build picker labels each profile ("store", "internal · dev client").
    profileInfo: Object.fromEntries(
      profiles.map((name) => {
        const p = resolveProfile(config, name)
        return [name, { distribution: p.distribution ?? "store", ...(p.devClient && { devClient: true }) }]
      }),
    ),
    devices: [],
    agents: store.listAgents(),
    approvals: store.listApprovals(),
    sessions: store.listSessions(),
    config: projectConfigEntries(config, source),
    logs: Object.fromEntries(builds.map(({ id }) => [id, store.tailLog(id)])),
    now,
  }
}

/** Projects outside Git can still open the deck with an empty release-notes page. */
export async function releaseNotes(root: string): Promise<Deck["releaseNotes"]> {
  try {
    const since = await lastReleaseTag(root)
    const commits = await commitsSince(root, since)
    const picked = new Set(commits.filter(pickedByDefault).map(({ sha }) => sha))
    return { since, commits, text: storeText(commits, picked), language: "en-US" }
  } catch {
    return undefined
  }
}
