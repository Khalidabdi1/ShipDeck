import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Vault } from "../vault"
import { runCommand, type SigningSpawn, signingSpawn } from "./command"

export const androidSigningScope = "android-signing"
export const androidKeystoreName = "keystore"

interface Keystore {
  bytes: string
  alias: string
  storePassword: string
  keyPassword: string
}

export async function importKeystore({
  vault,
  path,
  alias,
  storePassword,
  keyPassword,
  spawn = signingSpawn,
}: {
  vault: Vault
  path: string
  alias: string
  storePassword: string
  keyPassword: string
  spawn?: SigningSpawn
}): Promise<void> {
  const file = resolve(path)
  await runCommand(
    spawn,
    "Keystore verification",
    ["keytool", "-list", "-keystore", file, "-alias", alias, "-storepass:env", "SHIPDECK_KEYTOOL_PASSWORD"],
    { env: { ...process.env, SHIPDECK_KEYTOOL_PASSWORD: storePassword } },
  )
  const entry: Keystore = { bytes: readFileSync(file).toString("base64"), alias, storePassword, keyPassword }
  await vault.put(androidSigningScope, androidKeystoreName, JSON.stringify(entry), {
    kind: "keystore",
    info: { alias },
  })
}

export async function gradleSigningArgs({ vault, workDir }: { vault: Vault; workDir: string }) {
  const keystore = JSON.parse(await vault.getText(androidSigningScope, androidKeystoreName)) as Keystore
  const dir = mkdtempSync(join(resolve(workDir), ".shipdeck-android-"))
  const file = join(dir, "signing.keystore")
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  try {
    writeFileSync(file, Buffer.from(keystore.bytes, "base64"), { mode: 0o600, flag: "wx" })
    return {
      env: {
        "ORG_GRADLE_PROJECT_android.injected.signing.store.file": file,
        "ORG_GRADLE_PROJECT_android.injected.signing.key.alias": keystore.alias,
        "ORG_GRADLE_PROJECT_android.injected.signing.store.password": keystore.storePassword,
        "ORG_GRADLE_PROJECT_android.injected.signing.key.password": keystore.keyPassword,
      },
      cleanup,
    }
  } catch (error) {
    cleanup()
    throw error
  }
}

export async function exportKeystore(vault: Vault) {
  const keystore = JSON.parse(await vault.getText(androidSigningScope, androidKeystoreName)) as Keystore
  return { "signing.keystore": Buffer.from(keystore.bytes, "base64") }
}
