import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption"

/**
 * The vault keeps signing material and secret env values on this machine, encrypted with age
 * (X25519). The identity lives in `<vault>/identity.txt` with 0600 permissions, like an SSH key:
 * anyone who can read your home directory as you can open the vault, nobody else can.
 *
 * Layout:
 *   <vault>/identity.txt            the age identity (secret)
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

export interface Vault {
  dir: string
  recipient: string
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

async function loadOrCreateIdentity(dir: string): Promise<string> {
  const file = join(dir, "identity.txt")
  if (existsSync(file)) {
    const lines = readFileSync(file, "utf8").split("\n")
    const key = lines.find((l) => l.startsWith("AGE-SECRET-KEY-"))
    if (!key) throw new Error(`${file} does not contain an age identity.`)
    return key.trim()
  }
  const identity = await generateX25519Identity()
  const recipient = await identityToRecipient(identity)
  writeFileSync(
    file,
    `# ShipDeck vault identity. Keep it secret; back it up somewhere safe.\n# public key: ${recipient}\n${identity}\n`,
    {
      mode: 0o600,
    },
  )
  chmodSync(file, 0o600)
  return identity
}

export async function openVault(dir: string): Promise<Vault> {
  ensureDir(dir)
  const identity = await loadOrCreateIdentity(dir)
  const recipient = await identityToRecipient(identity)

  const scopeDir = (scope: string) => {
    assertSafeName("scope", scope)
    return join(dir, scope)
  }
  const indexPath = (scope: string) => join(scopeDir(scope), "index.json")
  const readIndex = (scope: string): VaultEntryMeta[] => {
    const p = indexPath(scope)
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as VaultEntryMeta[]) : []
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
