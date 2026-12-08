import { createHash } from "node:crypto"
import { realpathSync } from "node:fs"
import { appendFile, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { readConfig, type ShipdeckConfig, writeConfig } from "./config"
import type { EnvVar } from "./model"
import { vaultDir } from "./paths"
import { openVault, type Vault, vaultMetadata } from "./vault"

type EnvContext<V = Vault> = { root: string; config: ShipdeckConfig; vault: V }
type EnvEntry = Omit<EnvContext, "vault"> & { profile: string; name: string; vault?: Vault }
type StoredValue = { value: string; secret: false } | { scope: string; key: string; secret: true }

const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/
const isExpoPublic = (name: string) => name.startsWith("EXPO_PUBLIC_")

function validateName(name: string): void {
  if (!ENV_NAME.test(name))
    throw new Error("Invalid environment variable name. Use uppercase letters, digits, and underscores.")
}

function getProfile(config: ShipdeckConfig, profile: string) {
  const entry = config.profiles[profile]
  if (!entry || !Object.hasOwn(config.profiles, profile)) throw new Error(`Unknown profile "${profile}".`)
  return entry
}

// The shared vault rejects ":" in filenames. Hash the logical scope with the canonical
// project path so two projects using the same profile cannot read each other's secrets.
function vaultScope(root: string, profile: string): string {
  const scope = createHash("sha256").update(root).update("\0").update(`env:${profile}`).digest("hex")
  return `env-${scope}`
}

function vaultKey(name: string): string {
  // Also accept leading underscores and long names, which the vault filename rules disallow.
  return `var-${createHash("sha256").update(name).digest("hex")}`
}

function hasOwnSecret(scope: string, key: string): boolean {
  return vaultMetadata(vaultDir())
    .list(scope)
    .some(({ name }) => name === key)
}

function profileValues(context: EnvContext<Pick<Vault, "list">>, profile: string): Map<string, StoredValue> {
  const root = realpathSync(context.root)
  const chain = new Map<string, ShipdeckConfig["profiles"][string]>()
  for (let current: string | undefined = profile; current !== undefined; ) {
    if (chain.has(current)) throw new Error(`Profile inheritance cycle: ${[...chain.keys(), current].join(" -> ")}`)
    const entry = getProfile(context.config, current)
    chain.set(current, entry)
    current = entry.extends
  }

  const values = new Map<string, StoredValue>()
  for (const [name, entry] of [...chain].reverse()) {
    for (const [variable, value] of Object.entries(entry.env ?? {})) values.set(variable, { value, secret: false })
    const scope = vaultScope(root, name)
    for (const item of context.vault.list(scope)) {
      const variable = item.info?.variable
      if (item.kind === "env" && typeof variable === "string")
        values.set(variable, { scope, key: item.name, secret: true })
    }
  }
  return values
}

/** List effective profile values using vault metadata, without decrypting secrets. */
export function listEnv(root: string, config: ShipdeckConfig, vault = vaultMetadata(vaultDir())): EnvVar[] {
  const profiles = Object.keys(config.profiles)
  const rows = new Map<string, EnvVar>()
  for (const profile of profiles) {
    for (const [name, entry] of profileValues({ root, config, vault }, profile)) {
      const row = rows.get(name) ?? {
        name,
        values: Object.fromEntries(profiles.map((item) => [item, null])),
        secret: false,
        used: isExpoPublic(name) ? "build+ota" : "build",
      }
      row.values[profile] = entry.secret ? null : entry.value
      if (entry.secret) {
        row.secretProfiles ??= []
        row.secretProfiles.push(profile)
      }
      row.secret ||= entry.secret
      rows.set(name, row)
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name))
}

const writes = new Map<string, Promise<void>>()

async function serializeWrite(root: string, action: () => Promise<void>): Promise<void> {
  const pending = (writes.get(root) ?? Promise.resolve()).then(action)
  const settled = pending.catch(() => {})
  writes.set(root, settled)
  try {
    await pending
  } finally {
    if (writes.get(root) === settled) writes.delete(root)
  }
}

async function writeProfileEnv({ root, config, profile }: EnvEntry, env: Record<string, string>): Promise<void> {
  const profileConfig = getProfile(config, profile)
  const next = { ...profileConfig, env }
  await writeConfig(root, { ...config, profiles: { ...config.profiles, [profile]: next } })
  // Keep a caller's snapshot usable for further edits after the write succeeds.
  config.profiles[profile] = next
}

/** Replace a value in the chosen profile, removing any stale copy from the other store. */
export async function setEnv(entry: EnvEntry & { value: string; secret: boolean }): Promise<void> {
  const { config, profile, name, value, secret } = entry
  validateName(name)
  if (secret && isExpoPublic(name)) throw new Error("EXPO_PUBLIC_* variables ship inside the app and cannot be secret.")
  const root = realpathSync(entry.root)
  await serializeWrite(root, async () => {
    const env = { ...getProfile(config, profile).env }
    const scope = vaultScope(root, profile)
    const key = vaultKey(name)
    const vault = entry.vault ?? (secret || hasOwnSecret(scope, key) ? await openVault(vaultDir()) : undefined)
    if (secret && vault) {
      const hadPublicValue = Object.hasOwn(env, name)
      await vault.put(scope, key, value, { kind: "env", info: { variable: name } })
      if (hadPublicValue) {
        delete env[name]
        await writeProfileEnv(entry, env)
      }
    } else {
      await writeProfileEnv(entry, { ...env, [name]: value })
      if (vault?.has(scope, key)) vault.remove(scope, key)
    }
  })
}

/** Delete a profile's own value, revealing any inherited value. */
export async function deleteEnv(entry: EnvEntry): Promise<void> {
  const { config, profile, name } = entry
  validateName(name)
  const root = realpathSync(entry.root)
  await serializeWrite(root, async () => {
    const env = { ...getProfile(config, profile).env }
    if (Object.hasOwn(env, name)) {
      delete env[name]
      await writeProfileEnv(entry, env)
    }
    const scope = vaultScope(root, profile)
    const key = vaultKey(name)
    const vault = entry.vault ?? (hasOwnSecret(scope, key) ? await openVault(vaultDir()) : undefined)
    if (vault?.has(scope, key)) vault.remove(scope, key)
  })
}

/** Read a single effective secret after an explicit reveal. */
export async function revealEnv(root: string, config: ShipdeckConfig, profile: string, name: string) {
  const entry = profileValues({ root, config, vault: vaultMetadata(vaultDir()) }, profile).get(name)
  if (entry?.secret) return (await openVault(vaultDir())).getText(entry.scope, entry.key)
}

/** Decrypt only the effective values needed by the build's selected profile. */
export async function resolveEnv(profile: string, context?: EnvContext): Promise<Record<string, string>> {
  if (!context) {
    const root = process.cwd()
    const config = await readConfig(root)
    return resolveProjectEnv(root, config, profile)
  }
  const entries = await Promise.all(
    [...profileValues(context, profile)].map(
      async ([name, entry]) =>
        [name, entry.secret ? await context.vault.getText(entry.scope, entry.key) : entry.value] as const,
    ),
  )
  return Object.fromEntries(entries)
}

/** Open the vault for a pull only if this profile has an effective secret. */
export async function resolveProjectEnv(
  root: string,
  config: ShipdeckConfig,
  profile: string,
): Promise<Record<string, string>> {
  const values = profileValues({ root, config, vault: vaultMetadata(vaultDir()) }, profile)
  if ([...values.values()].some((entry) => entry.secret))
    return resolveEnv(profile, { root, config, vault: await openVault(vaultDir()) })
  return Object.fromEntries([...values].flatMap(([name, entry]) => (entry.secret ? [] : [[name, entry.value]])))
}

function dotenvValue(name: string, value: string): string {
  if (!/[\s#'"\x60$]/u.test(value) && !value.includes("\0")) return value
  if (!value.includes("\r") && !value.includes("\0")) {
    if (!value.includes("'")) return `'${value}'`
    if (!value.includes('"') && !/\\[nr]/.test(value)) return `"${value}"`
    if (!value.includes("`")) return `\`${value}\``
  }
  throw new Error(`Cannot represent ${name} in a dotenv file without changing its value.`)
}

/** Ignore the file before exporting and atomically replace it with a private copy. */
export async function pullEnv(root: string, profile: string, values: Record<string, string>): Promise<string> {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(profile)) throw new Error("Invalid profile name for a dotenv filename.")
  const basename = `.env.${profile}`
  const path = join(root, basename)
  const contents = Object.entries(values).map(([name, value]) => {
    validateName(name)
    return `${name}=${dotenvValue(name, value)}\n`
  })
  await serializeWrite(realpathSync(root), async () => {
    const ignore = join(root, ".gitignore")
    const current = await readFile(ignore, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return ""
      throw error
    })
    const rule = `/${basename}`
    const lines = current.split(/\r?\n/)
    const index = lines.findLastIndex((line) => line === rule || line === basename)
    if (index < 0 || lines.slice(index + 1).some((line) => line.startsWith("!"))) {
      await appendFile(ignore, `${current && !current.endsWith("\n") ? "\n" : ""}${rule}\n`)
    }
    const temp = await mkdtemp(join(root, ".shipdeck-env-"))
    try {
      const file = join(temp, basename)
      await writeFile(file, contents.join(""), { mode: 0o600 })
      await rename(file, path)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })
  return path
}

/**
 * The vault secrets a build of this profile needs, by variable name. Public values already reach
 * the build through the profile's env; these are added to the build's environment and scrubbed
 * from its log. A project with no secrets never opens the vault (no keychain prompt).
 */
export async function buildSecrets(
  root: string,
  config: ShipdeckConfig,
  profile: string,
): Promise<Record<string, string>> {
  const entries = [...profileValues({ root, config, vault: vaultMetadata(vaultDir()) }, profile)]
  const secrets = entries.flatMap(([name, entry]) => (entry.secret ? [{ name, ...entry }] : []))
  if (!secrets.length) return {}
  const vault = await openVault(vaultDir())
  return Object.fromEntries(
    await Promise.all(secrets.map(async ({ name, scope, key }) => [name, await vault.getText(scope, key)] as const)),
  )
}
