import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption"

/**
 * The vault keeps signing material and secret env values on this machine, encrypted with age
 * (X25519). The age identity (the key) is kept, in order of preference:
 *   1. in SHIPDECK_VAULT_KEY, for CI and headless runners;
 *   2. in the OS keychain (macOS Keychain, Linux Secret Service, Windows Credential Manager);
 *   3. in `<vault>/identity.txt` with 0600 permissions, only when no keychain is available.
 * `vault.keyStore` says which one is in use, so the UI never claims more than is true.
 *
 * Layout:
 *   <vault>/identity.txt            the age identity, only with the file fallback (secret)
 *   <vault>/<scope>/<name>.age      one encrypted entry
 *   <vault>/<scope>/index.json      non-secret metadata for listing (kind, size, dates)
 *
 * A scope is usually a project's bundle id, so two apps never share credentials by accident.
 */

export interface VaultEntryMeta {
  name: string
  kind: string
  bytes: number
  createdAt: number
  /** Anything non-secret worth showing in the TUI: team id, expiry, alias, profile names… */
  info?: Record<string, string | number | boolean>
}

/** Where the vault's key is kept. */
export type KeyStoreKind = "env" | "keychain" | "file"

export interface KeyStore {
  kind: KeyStoreKind
  get(): Promise<string | null>
  set(identity: string): Promise<void>
}

export interface Vault {
  dir: string
  recipient: string
  keyStore: KeyStoreKind
  put(
    scope: string,
    name: string,
    data: Uint8Array | string,
    meta: Omit<VaultEntryMeta, "name" | "bytes" | "createdAt"> & { createdAt?: number },
  ): Promise<VaultEntryMeta>
  get(scope: string, name: string): Promise<Uint8Array>
  getText(scope: string, name: string): Promise<string>
  has(scope: string, name: string): boolean
  list(scope: string): VaultEntryMeta[]
  scopes(): string[]
  remove(scope: string, name: string): void
}

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/

/** Scope and entry names become file names, so only a safe subset is allowed (no slashes, no ".."). */
export function assertSafeName(kind: "scope" | "name", value: string): void {
  if (!SAFE.test(value) || value.includes("..")) {
    throw new Error(`Invalid vault ${kind} "${value}": use letters, digits, ".", "_", "@" or "-".`)
  }
}

function ensureDir(path: string): void {
  if (!existsSync(path)) mkdirSync(path, { recursive: true, mode: 0o700 })
  chmodSync(path, 0o700)
}

const KEYCHAIN_SERVICE = "dev.shipdeck.vault"
const IDENTITY = /^AGE-SECRET-KEY-1[0-9A-Z]+$/

/** The key file next to the vault, 0600 like an SSH key. Used only when there is no keychain. */
export function fileKeyStore(dir: string): KeyStore {
  const file = join(dir, "identity.txt")
  return {
    kind: "file",
    async get() {
      if (!existsSync(file)) return null
      const key = readFileSync(file, "utf8")
        .split("\n")
        .find((l) => l.startsWith("AGE-SECRET-KEY-"))
      if (!key) throw new Error(`${file} does not contain an age identity.`)
      return key.trim()
    },
    async set(identity) {
      const recipient = await identityToRecipient(identity)
      const note = "# ShipDeck vault identity. Keep it secret; back it up somewhere safe."
      writeFileSync(file, `${note}\n# public key: ${recipient}\n${identity}\n`, { mode: 0o600 })
      chmodSync(file, 0o600)
    },
  }
}

/** The OS keychain, one entry per vault folder. */
export function keychainKeyStore(dir: string): KeyStore {
  const entry = { service: KEYCHAIN_SERVICE, name: dir }
  return {
    kind: "keychain",
    get: () => Bun.secrets.get(entry),
    set: (identity) => Bun.secrets.set({ ...entry, value: identity }),
  }
}

/**
 * Pick where the key lives: the environment, then the keychain, then the file. A keychain that
 * can't be reached (no Secret Service on a headless Linux box) falls back to the file, and an
 * existing key file is kept so a vault made without a keychain still opens.
 */
export async function defaultKeyStore(dir: string, env = process.env): Promise<KeyStore> {
  const fromEnv = env.SHIPDECK_VAULT_KEY?.trim()
  if (fromEnv) {
    if (!IDENTITY.test(fromEnv)) throw new Error("SHIPDECK_VAULT_KEY is not an age identity (AGE-SECRET-KEY-1…).")
    return {
      kind: "env",
      get: async () => fromEnv,
      set: async () => {
        throw new Error("The vault key comes from SHIPDECK_VAULT_KEY and can't be replaced here.")
      },
    }
  }
  const file = fileKeyStore(dir)
  if (await file.get()) return file
  const keychain = keychainKeyStore(dir)
  try {
    await keychain.get()
    return keychain
  } catch {
    return file
  }
}

async function loadOrCreateIdentity(store: KeyStore): Promise<string> {
  const existing = await store.get()
  if (existing) return existing
  const identity = await generateX25519Identity()
  await store.set(identity)
  return identity
}

/** Read vault metadata without loading an identity or creating a vault. */
export function vaultMetadata(dir: string): Pick<Vault, "list"> {
  return {
    list(scope) {
      assertSafeName("scope", scope)
      const path = join(dir, scope, "index.json")
      return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as VaultEntryMeta[]) : []
    },
  }
}

export async function openVault(dir: string, keyStore?: KeyStore): Promise<Vault> {
  ensureDir(dir)
  const store = keyStore ?? (await defaultKeyStore(dir))
  const identity = await loadOrCreateIdentity(store)
  const recipient = await identityToRecipient(identity)

  const scopeDir = (scope: string) => {
    assertSafeName("scope", scope)
    return join(dir, scope)
  }
  const indexPath = (scope: string) => join(scopeDir(scope), "index.json")
  const readIndex = (scope: string): VaultEntryMeta[] => {
    return vaultMetadata(dir).list(scope)
  }
  const writeIndex = (scope: string, entries: VaultEntryMeta[]) => {
    writeFileSync(indexPath(scope), `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 })
  }
  const entryPath = (scope: string, name: string) => {
    assertSafeName("name", name)
    return join(scopeDir(scope), `${name}.age`)
  }

  const get = async (scope: string, name: string): Promise<Uint8Array> => {
    const path = entryPath(scope, name)
    if (!existsSync(path)) throw new Error(`Vault has no "${name}" in ${scope}.`)
    const d = new Decrypter()
    d.addIdentity(identity)
    return d.decrypt(readFileSync(path))
  }

  return {
    dir,
    recipient,
    keyStore: store.kind,
    get,
    async put(scope, name, data, meta) {
      const path = entryPath(scope, name)
      ensureDir(scopeDir(scope))
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data
      const e = new Encrypter()
      e.addRecipient(recipient)
      writeFileSync(path, await e.encrypt(bytes), { mode: 0o600 })
      const entry: VaultEntryMeta = {
        name,
        kind: meta.kind,
        bytes: bytes.byteLength,
        createdAt: meta.createdAt ?? Date.now(),
        ...(meta.info ? { info: meta.info } : {}),
      }
      writeIndex(scope, [...readIndex(scope).filter((x) => x.name !== name), entry])
      return entry
    },
    async getText(scope, name) {
      return new TextDecoder().decode(await get(scope, name))
    },
    has(scope, name) {
      return existsSync(entryPath(scope, name))
    },
    list(scope) {
      return existsSync(scopeDir(scope)) ? readIndex(scope) : []
    },
    scopes() {
      return readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    },
    remove(scope, name) {
      rmSync(entryPath(scope, name), { force: true })
      writeIndex(
        scope,
        readIndex(scope).filter((x) => x.name !== name),
      )
    },
  }
}
