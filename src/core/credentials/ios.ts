import { randomBytes, randomUUID, X509Certificate } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import type { Credential } from "../model"
import type { Vault, VaultEntryMeta } from "../vault"
import { androidKeystoreName, androidSigningScope } from "./android"
import type { AscClient, ProfileType } from "./asc"
import { runCommand, type SigningSpawn, signingSpawn } from "./command"

const scope = "ios-signing"
const storeProfile = "IOS_APP_STORE"
type SigningKind = ProfileType | "store" | "app-store" | "internal" | "ad-hoc" | "development"

interface SigningSet {
  key: string
  certificate: string
  p12: string
  password: string
  profile: string
}

interface GenerateOptions {
  asc: Pick<
    AscClient,
    | "findBundleId"
    | "createBundleId"
    | "createCertificate"
    | "revokeCertificate"
    | "listProfiles"
    | "createProfile"
    | "deleteProfile"
  >
  vault: Vault
  bundleId: string
  team?: string
  type?: "IOS_APP_STORE" | "IOS_APP_ADHOC"
  devices?: string[]
  spawn?: SigningSpawn
}

function current(vault: Pick<Vault, "list" | "has">, bundleId: string, type: ProfileType): VaultEntryMeta | undefined {
  return vault
    .list(scope)
    .findLast((row) => row.info?.bundleId === bundleId && row.info.profileType === type && vault.has(scope, row.name))
}

function pemCertificate(base64: string): string {
  return `-----BEGIN CERTIFICATE-----\n${base64.match(/.{1,64}/g)?.join("\n")}\n-----END CERTIFICATE-----\n`
}

/** Store each certificate and its matching profile as one encrypted entry. A renewal cannot mix generations. */
export async function generateDistribution({
  asc,
  vault,
  bundleId,
  team,
  type = storeProfile,
  devices = [],
  spawn = signingSpawn,
}: GenerateOptions) {
  if (type === "IOS_APP_ADHOC" && !devices.length) {
    throw new Error("Register an iOS device with shipdeck devices add --name <name> --udid <udid> first.")
  }
  const bundle = (await asc.findBundleId(bundleId)) ?? (await asc.createBundleId(bundleId, bundleId))
  const dir = mkdtempSync(join(tmpdir(), "shipdeck-ios-"))
  const name = randomUUID()
  let certificateId: string | undefined
  let newProfileId: string | undefined
  try {
    const key = join(dir, "key.pem")
    const csr = join(dir, "request.pem")
    const cert = join(dir, "certificate.pem")
    const p12 = join(dir, "signing.p12")
    for (const path of [key, csr, cert, p12]) writeFileSync(path, "", { mode: 0o600, flag: "wx" })
    await runCommand(spawn, "OpenSSL certificate request", [
      "openssl",
      "req",
      "-new",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      csr,
      "-subj",
      "/CN=ShipDeck",
    ])
    const certificate = await asc.createCertificate(readFileSync(csr, "utf8"), "DISTRIBUTION")
    certificateId = certificate.id
    const content = certificate.attributes.certificateContent
    if (!content) throw new Error("App Store Connect returned an empty certificate.")
    const x509 = new X509Certificate(Buffer.from(content, "base64"))
    const certificateExpiresAt = Date.parse(x509.validTo)
    const certificateTeam = x509.toLegacyObject().subject.OU
    if (team && certificateTeam !== team)
      throw new Error("The distribution certificate belongs to a different Apple team.")
    writeFileSync(cert, pemCertificate(content))
    const password = randomBytes(32).toString("base64url")
    await runCommand(
      spawn,
      "OpenSSL PKCS#12 export",
      ["openssl", "pkcs12", "-export", "-legacy", "-inkey", key, "-in", cert, "-out", p12, "-passout", "stdin"],
      { input: `${password}\n` },
    )
    const reusable = (await asc.listProfiles(bundle.id)).find(
      ({ attributes, relationships }) =>
        attributes.profileType === type &&
        attributes.profileState === "ACTIVE" &&
        Boolean(attributes.profileContent) &&
        Date.parse(attributes.expirationDate ?? "") > Date.now() &&
        relationships?.certificates?.data?.some(({ id }) => id === certificateId),
    )
    const profile =
      reusable ??
      (await asc.createProfile(`ShipDeck ${bundleId} ${name.slice(0, 8)}`, type, bundle.id, [certificateId], devices))
    if (!reusable) newProfileId = profile.id
    const profileContent = profile.attributes.profileContent
    const profileExpiresAt = Date.parse(profile.attributes.expirationDate ?? "")
    if (!profileContent || !Number.isFinite(profileExpiresAt)) {
      throw new Error("App Store Connect returned an incomplete provisioning profile.")
    }
    const set: SigningSet = {
      key: readFileSync(key, "utf8"),
      certificate: content,
      p12: readFileSync(p12).toString("base64"),
      password,
      profile: profileContent,
    }
    await vault.put(scope, name, JSON.stringify(set), {
      kind: "ios-signing",
      info: {
        bundleId,
        certificateId,
        certificateName: certificate.attributes.displayName ?? certificate.attributes.name ?? "Apple Distribution",
        certificateExpiresAt,
        profileId: profile.id,
        profileName: profile.attributes.name,
        profileType: type,
        profileExpiresAt,
        ...(typeof certificateTeam === "string" ? { teamId: certificateTeam } : {}),
      },
    })
    return { certificateId, profileId: profile.id }
  } catch (error) {
    // Only roll back resources created for this attempt.
    if (vault.has(scope, name)) vault.remove(scope, name)
    if (newProfileId) await asc.deleteProfile(newProfileId).catch(() => {})
    if (certificateId) await asc.revokeCertificate(certificateId).catch(() => {})
    throw error
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function renew(options: GenerateOptions) {
  const previous = current(options.vault, options.bundleId, options.type ?? storeProfile)
  const replacement = await generateDistribution(options)
  const oldId = previous?.info?.certificateId
  if (previous && typeof oldId === "string" && oldId !== replacement.certificateId) {
    await options.asc.revokeCertificate(oldId)
    options.vault.remove(scope, previous.name)
  }
  return replacement
}

function profileType(kind: SigningKind): ProfileType {
  switch (kind) {
    case "store":
    case "app-store":
      return storeProfile
    case "internal":
    case "ad-hoc":
      return "IOS_APP_ADHOC"
    case "development":
      return "IOS_APP_DEVELOPMENT"
    default:
      return kind
  }
}

const profileLeases = new Map<string, { count: number; installed: boolean }>()

export function hasIosSigning(vault: Pick<Vault, "list" | "has">, bundleId: string, kind: SigningKind): boolean {
  const entry = current(vault, bundleId, profileType(kind))
  return (
    !!entry &&
    [entry.info?.certificateExpiresAt, entry.info?.profileExpiresAt].every(
      (expiry) => typeof expiry !== "number" || expiry > Date.now(),
    )
  )
}

function installProfile(path: string, bytes: Buffer): () => void {
  let lease = profileLeases.get(path)
  if (!lease) {
    const installed = !existsSync(path)
    if (installed) writeFileSync(path, bytes, { mode: 0o600, flag: "wx" })
    else if (!readFileSync(path).equals(bytes)) throw new Error("A different profile already uses this UUID.")
    lease = { count: 0, installed }
    profileLeases.set(path, lease)
  }
  lease.count++
  return () => {
    if (--lease.count > 0) return
    profileLeases.delete(path)
    if (lease.installed && existsSync(path) && readFileSync(path).equals(bytes)) rmSync(path, { force: true })
  }
}

let searchListOperation = Promise.resolve()
function withSearchList<T>(operation: () => Promise<T>): Promise<T> {
  const result = searchListOperation.then(operation)
  searchListOperation = result.then(
    () => {},
    () => {},
  )
  return result
}

export async function installSigning({
  vault,
  bundleId,
  kind,
  workDir = process.cwd(),
  homeDir = homedir(),
  spawn = signingSpawn,
}: {
  vault: Vault
  bundleId: string
  kind: SigningKind
  workDir?: string
  homeDir?: string
  spawn?: SigningSpawn
}) {
  const entry = current(vault, bundleId, profileType(kind))
  if (!entry) throw new Error("The vault has no matching iOS signing credentials.")
  const set = JSON.parse(await vault.getText(scope, entry.name)) as SigningSet
  const dir = mkdtempSync(join(realpathSync(workDir), ".shipdeck-ios-"))
  const keychain = join(dir, "signing.keychain-db")
  const security = (command: string, ...args: string[]) =>
    runCommand(spawn, `security ${command}`, ["security", command, ...args])
  // Interactive security commands accept a single line on stdin and return its exit status.
  const withPassword = (command: string, ...args: string[]) =>
    runCommand(spawn, `security ${command}`, ["security", "-i"], {
      input: `${command} ${args.map((arg) => JSON.stringify(arg)).join(" ")}\n`,
    })
  const readSearchList = async () =>
    (await security("list-keychains", "-d", "user")).split("\n").flatMap((line) => {
      const quoted = /^\s*"(.*)"\s*$/.exec(line)
      return quoted?.[1] ? [quoted[1]] : []
    })
  let searchChanged = false
  let originalKeychains: string[] = []
  const releaseProfiles: (() => void)[] = []
  let cleanupPromise: Promise<void> | undefined
  const cleanup = () =>
    (cleanupPromise ??= (async () => {
      try {
        if (searchChanged) {
          await withSearchList(async () => {
            try {
              if (existsSync(keychain)) await security("delete-keychain", keychain)
            } finally {
              const existing = await readSearchList()
              const remaining = existing.filter((path) => path !== keychain)
              const expected = originalKeychains.filter((path) => path !== keychain)
              if (existing.length !== remaining.length || (!remaining.length && expected.length)) {
                await security("list-keychains", "-d", "user", "-s", ...(remaining.length ? remaining : expected))
              }
            }
          })
        }
      } finally {
        try {
          for (const release of releaseProfiles) release()
        } finally {
          rmSync(dir, { recursive: true, force: true })
        }
      }
    })())
  try {
    const profile = join(dir, "profile.mobileprovision")
    const bytes = Buffer.from(set.profile, "base64")
    const p12 = join(dir, "signing.p12")
    writeFileSync(profile, bytes, { mode: 0o600, flag: "wx" })
    writeFileSync(p12, Buffer.from(set.p12, "base64"), { mode: 0o600, flag: "wx" })
    const plist = await security("cms", "-D", "-i", profile)
    const extract = async (field: string) =>
      (
        await runCommand(
          spawn,
          "Provisioning profile extraction",
          ["plutil", "-extract", field, "raw", "-o", "-", "-"],
          { input: plist },
        )
      ).trim()
    const [profileUuid, teamId] = await Promise.all([extract("UUID"), extract("TeamIdentifier.0")])
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(profileUuid) || !/^[a-z\d]+$/i.test(teamId)) {
      throw new Error("The provisioning profile has an invalid UUID or team ID.")
    }
    if (typeof entry.info?.teamId === "string" && entry.info.teamId !== teamId) {
      throw new Error("The provisioning profile and certificate belong to different Apple teams.")
    }

    const password = randomBytes(32).toString("base64url")
    await withSearchList(async () => {
      originalKeychains = await readSearchList()
      searchChanged = true
      await withPassword("create-keychain", "-p", password, keychain)
      await security("list-keychains", "-d", "user", "-s", keychain, ...originalKeychains)
    })
    await security("set-keychain-settings", keychain)
    await withPassword("unlock-keychain", "-p", password, keychain)
    // security import has no passphrase-stdin option. Only this invocation passes a
    // secret in argv, and runCommand never logs argv or exposes child diagnostics.
    await security("import", p12, "-k", keychain, "-f", "pkcs12", "-P", set.password, "-T", "/usr/bin/codesign")
    await withPassword("set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", password, keychain)
    rmSync(p12)
    rmSync(profile)

    // Xcode 16 moved its profile directory. Keep both locations for older Xcode installations.
    for (const profiles of [
      join(homeDir, "Library", "MobileDevice", "Provisioning Profiles"),
      join(homeDir, "Library", "Developer", "Xcode", "UserData", "Provisioning Profiles"),
    ]) {
      mkdirSync(profiles, { recursive: true, mode: 0o700 })
      releaseProfiles.push(installProfile(join(profiles, `${profileUuid}.mobileprovision`), bytes))
    }
    const codeSignIdentity = new X509Certificate(Buffer.from(set.certificate, "base64")).fingerprint.replaceAll(":", "")
    return { keychain, profileUuid, teamId, codeSignIdentity, cleanup }
  } catch (error) {
    await cleanup().catch(() => {})
    throw error
  }
}

function expiryState(expiresAt?: number): Credential["state"] {
  if (expiresAt === undefined) return "ok"
  const remaining = expiresAt - Date.now()
  if (remaining <= 0) return "expired"
  return remaining < 30 * 86_400_000 ? "expiring" : "ok"
}

export function credentialRows(vault: Pick<Vault, "list" | "has">): Credential[] {
  const rows: Credential[] = []
  const seen = new Set<string>()
  for (const entry of vault.list(scope).reverse()) {
    const info = entry.info
    if (typeof info?.bundleId !== "string" || typeof info.profileType !== "string") continue
    const key = `${info.bundleId}:${info.profileType}`
    if (seen.has(key)) continue
    seen.add(key)
    const present = vault.has(scope, entry.name)
    const certExpiry = typeof info.certificateExpiresAt === "number" ? info.certificateExpiresAt : undefined
    const profileExpiry = typeof info.profileExpiresAt === "number" ? info.profileExpiresAt : undefined
    rows.push(
      {
        id: `${key}:cert`,
        os: "ios",
        kind: info.profileType === "IOS_APP_DEVELOPMENT" ? "development-cert" : "distribution-cert",
        name: typeof info.certificateName === "string" ? info.certificateName : "Signing certificate",
        detail: info.bundleId,
        expiresAt: certExpiry,
        state: present ? expiryState(certExpiry) : "missing",
      },
      {
        id: `${key}:profile`,
        os: "ios",
        kind: "provisioning-profile",
        name: typeof info.profileName === "string" ? info.profileName : "Provisioning profile",
        detail: info.bundleId,
        expiresAt: profileExpiry,
        state: present ? expiryState(profileExpiry) : "missing",
      },
    )
  }
  if (rows.length === 0) {
    rows.push(
      {
        id: "ios:cert",
        os: "ios",
        kind: "distribution-cert",
        name: "Apple Distribution",
        detail: "",
        state: "missing",
      },
      {
        id: "ios:profile",
        os: "ios",
        kind: "provisioning-profile",
        name: "Provisioning profile",
        detail: "",
        state: "missing",
      },
    )
  }
  const keystore = vault.list(androidSigningScope).find((entry) => entry.name === androidKeystoreName)
  rows.push({
    id: "android:keystore",
    os: "android",
    kind: "keystore",
    name: "Android keystore",
    detail: typeof keystore?.info?.alias === "string" ? keystore.info.alias : "",
    state: vault.has(androidSigningScope, androidKeystoreName) ? "ok" : "missing",
  })
  return rows
}

/** Export the selected iOS row as a matching signing set for use on another machine. */
export async function exportIosSigning(vault: Vault, row: Credential) {
  const type = row.id.split(":")[1]
  if (type !== "IOS_APP_STORE" && type !== "IOS_APP_ADHOC" && type !== "IOS_APP_DEVELOPMENT") {
    throw new Error("No iOS signing credentials selected.")
  }
  const entry = current(vault, row.detail, type)
  if (!entry) throw new Error("No iOS signing credentials selected.")
  const set = JSON.parse(await vault.getText(scope, entry.name)) as SigningSet
  return {
    "signing.p12": Buffer.from(set.p12, "base64"),
    "signing.password": set.password,
    "profile.mobileprovision": Buffer.from(set.profile, "base64"),
  }
}
