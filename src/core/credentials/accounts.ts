import { existsSync } from "node:fs"
import { join } from "node:path"
import type { ShipdeckConfig } from "../config"
import type { Credential } from "../model"
import { vaultDir } from "../paths"
import { appStoreKeyScope } from "../submit/appstore"
import { playKeyScope } from "../submit/play"
import { assertSafeName, type Vault, vaultMetadata } from "../vault"

export const playKeyName = "service-account"

export function signingMetadata(dir = vaultDir()): Pick<Vault, "list" | "has"> {
  return {
    ...vaultMetadata(dir),
    has(scope, name) {
      assertSafeName("scope", scope)
      assertSafeName("name", name)
      return existsSync(join(dir, scope, `${name}.age`))
    },
  }
}

export function storedAscKey(vault: Pick<Vault, "list" | "has">, config?: ShipdeckConfig["submit"]) {
  const configured = config?.ios
  const entry = vault
    .list(appStoreKeyScope)
    .findLast(
      ({ name, info }) =>
        typeof info?.keyId === "string" &&
        typeof info.issuerId === "string" &&
        (!configured || (info.keyId === configured.ascApiKeyId && info.issuerId === configured.ascIssuerId)) &&
        vault.has(appStoreKeyScope, name),
    )
  const keyId = entry?.info?.keyId
  const issuerId = entry?.info?.issuerId
  if (entry && typeof keyId === "string" && typeof issuerId === "string") {
    return { keyId, issuerId, vaultEntry: entry.name }
  }
  // EAS-imported settings can already point at conventionally named vault entries.
  if (configured) {
    const vaultEntry = `AuthKey_${configured.ascApiKeyId}.p8`
    if (/^[a-z\d]{1,64}$/i.test(configured.ascApiKeyId) && vault.has(appStoreKeyScope, vaultEntry)) {
      return { keyId: configured.ascApiKeyId, issuerId: configured.ascIssuerId, vaultEntry }
    }
  }
}

export function storeAccountRows(vault: Pick<Vault, "list" | "has">, config?: ShipdeckConfig["submit"]): Credential[] {
  const asc = storedAscKey(vault, config)
  return [
    {
      id: "asc",
      os: "ios",
      kind: "store-key",
      name: "ASC API key",
      detail: asc?.keyId ?? "",
      state: asc ? "ok" : "missing",
    },
    {
      id: "play",
      os: "android",
      kind: "store-key",
      name: "Play service account",
      detail: "json",
      state: vault.has(playKeyScope, playKeyName) ? "ok" : "missing",
    },
  ]
}
