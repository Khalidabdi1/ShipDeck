import { afterEach, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gradleSigningArgs, importKeystore } from "../../src/core/credentials/android"
import type { SigningSpawn } from "../../src/core/credentials/command"
import { credentialRows, generateDistribution, installSigning, renew } from "../../src/core/credentials/ios"
import { registerDevices, udidQrPayload } from "../../src/core/devices"
import { fileKeyStore, openVault } from "../../src/core/vault"
import { distributionCertificate } from "../support/signing"

const paths: string[] = []
afterEach(() => {
  for (const path of paths.splice(0)) rmSync(path, { recursive: true, force: true })
})

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "shipdeck-credentials-test-"))
  paths.push(dir)
  const path = join(dir, "vault")
  return { dir, vault: await openVault(path, fileKeyStore(path)) }
}

test("Android keystore uses child env for passwords and a protected temporary file", async () => {
  const { dir, vault } = await fixture()
  const path = join(dir, "imported.keystore")
  const storePassword = "test-store-password"
  const keyPassword = "test-key-password"
  const bytes = "synthetic-keystore"
  writeFileSync(path, bytes, { mode: 0o600 })
  await importKeystore({
    vault,
    path,
    alias: "upload",
    storePassword,
    keyPassword,
    spawn(argv, options) {
      expect(argv).toEqual([
        "keytool",
        "-list",
        "-keystore",
        path,
        "-alias",
        "upload",
        "-storepass:env",
        "SHIPDECK_KEYTOOL_PASSWORD",
      ])
      expect(options.env?.SHIPDECK_KEYTOOL_PASSWORD === storePassword).toBe(true)
      expect(options.stdin).toBe("ignore")
      return { exited: Promise.resolve(0), stdout: new Blob().stream(), stderr: new Blob().stream() }
    },
  })
  const gradle = await gradleSigningArgs({ vault, workDir: dir })
  const staged = gradle.env["ORG_GRADLE_PROJECT_android.injected.signing.store.file"]
  if (!staged) throw new Error("Missing keystore path.")
  expect(statSync(staged).mode & 0o777).toBe(0o600)
  expect(readFileSync(staged, "utf8") === bytes).toBe(true)
  expect(gradle.env["ORG_GRADLE_PROJECT_android.injected.signing.key.alias"]).toBe("upload")
  expect(gradle.env["ORG_GRADLE_PROJECT_android.injected.signing.store.password"] === storePassword).toBe(true)
  expect(gradle.env["ORG_GRADLE_PROJECT_android.injected.signing.key.password"] === keyPassword).toBe(true)
  const rows = JSON.stringify(credentialRows(vault))
  expect(rows.includes(storePassword) || rows.includes(keyPassword) || rows.includes(bytes)).toBe(false)
  gradle.cleanup()
  expect(existsSync(staged)).toBe(false)
})

test("credential rows use display metadata without decrypting the signing set", async () => {
  const { vault } = await fixture()
  const secret = "synthetic-signing-set"
  expect(credentialRows(vault).every((row) => row.state === "missing")).toBe(true)
  await vault.put("ios-signing", "test-ios", secret, {
    kind: "ios-signing",
    info: {
      bundleId: "com.example.ios",
      profileType: "IOS_APP_STORE",
      certificateName: "Example Distribution",
      certificateExpiresAt: Date.now() + 86_400_000,
      profileName: "Example Profile",
      profileExpiresAt: Date.now() - 1,
      ignored: secret,
    },
  })
  const rows = credentialRows(vault)
  expect(rows.map(({ name, state }) => [name, state])).toEqual([
    ["Example Distribution", "expiring"],
    ["Example Profile", "expired"],
    ["Android keystore", "missing"],
  ])
  expect(JSON.stringify(rows).includes(secret)).toBe(false)
})

test("device registration reuses known UDIDs and emits escaped Profile Service XML", async () => {
  const seen: string[] = []
  const devices = await registerDevices({
    asc: {
      listDevices: async () => [
        { type: "devices", id: "known", attributes: { name: "Phone", udid: "ABC", platform: "IOS" } },
      ],
      registerDevice: async (name, udid, platform = "IOS") => {
        seen.push(udid)
        return { type: "devices", id: "new", attributes: { name, udid, platform } }
      },
    },
    devices: [
      { name: "Known", udid: "abc" },
      { name: "New", udid: "123" },
      { name: "Duplicate", udid: "123" },
    ],
  })
  expect(seen).toEqual(["123"])
  expect(devices.map(({ id }) => id)).toEqual(["known", "new", "new"])
  const profile = udidQrPayload("https://example.invalid/register?one=1&two=2")
  expect(profile).toContain("one=1&amp;two=2")
  for (const field of ["UDID", "PRODUCT", "VERSION"]) expect(profile).toContain(`<string>${field}</string>`)
})

function child(stdout = "", exited = Promise.resolve(0)) {
  return { stdout: new Blob([stdout]).stream(), stderr: new Blob().stream(), exited }
}

test("iOS renews after storing the new signing set and cleans temporary signing files", async () => {
  const { dir, vault } = await fixture()
  const bundleId = "com.example.ios"
  let number = 0
  let tempKey = ""
  const revoked: string[] = []
  const bundle = {
    id: "bundle",
    type: "bundleIds",
    attributes: { name: "Example", identifier: bundleId, platform: "IOS" },
  } as const
  const asc: Parameters<typeof generateDistribution>[0]["asc"] = {
    findBundleId: async () => undefined,
    createBundleId: async (name, identifier) => {
      // Apple rejects punctuation in the App ID name, and the identifier comes second.
      expect(name).toMatch(/^[A-Za-z0-9 ]+$/)
      expect(identifier).toBe(bundleId)
      return bundle
    },
    createCertificate: async (csr, type) => {
      expect(csr).toBe("synthetic csr")
      return {
        type: "certificates",
        id: `cert-${++number}`,
        attributes: {
          certificateType: type,
          name: "Example Distribution",
          certificateContent: distributionCertificate,
        },
      }
    },
    async revokeCertificate(id) {
      expect(vault.list("ios-signing")).toHaveLength(2)
      revoked.push(id)
    },
    listProfiles: async () => [],
    createProfile: async (name, profileType, _bundle, certificates) => {
      expect(certificates).toEqual([`cert-${number}`])
      return {
        id: `profile-${number}`,
        type: "profiles",
        attributes: {
          name,
          profileType,
          profileContent: Buffer.from("synthetic-profile").toString("base64"),
          expirationDate: new Date(Date.now() + 86_400_000).toISOString(),
        },
      }
    },
    deleteProfile: async () => {},
  }
  const openssl: SigningSpawn = (argv, options) => {
    const flag = argv[1] === "req" ? "-keyout" : "-out"
    const path = argv[argv.indexOf(flag) + 1]
    if (!path) throw new Error("Missing output path.")
    expect(statSync(path).mode & 0o777).toBe(0o600)
    if (argv[1] === "req") {
      tempKey = path
      const csr = argv[argv.indexOf("-out") + 1]
      if (!csr) throw new Error("Missing CSR path.")
      writeFileSync(path, "synthetic-key")
      writeFileSync(csr, "synthetic csr")
    } else {
      expect(argv).toContain("-legacy")
      expect(argv.slice(-2)).toEqual(["-passout", "stdin"])
      expect(options.stdin instanceof Blob).toBe(true)
      writeFileSync(path, "synthetic-p12")
    }
    return child()
  }
  const options = { asc, vault, bundleId, team: "TESTTEAM", spawn: openssl }
  await generateDistribution(options)
  expect(existsSync(tempKey)).toBe(false)
  expect(await renew(options)).toEqual({ certificateId: "cert-2", profileId: "profile-2" })
  expect(existsSync(tempKey)).toBe(false)
  expect(revoked).toEqual(["cert-1"])
  expect(vault.list("ios-signing")).toHaveLength(1)

  const uuid = "abc00000-0000-0000-0000-000000000001"
  let searchList = ["/original.keychain"]
  const installed = await installSigning({
    vault,
    bundleId,
    kind: "app-store",
    workDir: dir,
    homeDir: dir,
    spawn(argv, options) {
      const [tool, command] = argv
      if (tool === "plutil") return child(argv[2] === "UUID" ? uuid : "TESTTEAM")
      if (command === "-i") {
        const exited = (async () => {
          if (!(options.stdin instanceof Blob)) throw new Error("Missing stdin.")
          const line = await options.stdin.text()
          if (line.startsWith("create-keychain")) {
            const path = /"([^"]+)"\s*$/.exec(line)?.[1]
            if (!path) throw new Error("Missing keychain path.")
            writeFileSync(path, "", { mode: 0o600 })
          }
          return 0
        })()
        return child("", exited)
      }
      if (command === "list-keychains") {
        if (argv[4] === "-s") searchList = argv.slice(5)
        return child(searchList.map((path) => `    "${path}"`).join("\n"))
      }
      if (command === "delete-keychain") {
        const path = argv[2]
        if (path) rmSync(path)
      }
      return child()
    },
  })
  const profile = join(dir, "Library", "MobileDevice", "Provisioning Profiles", `${uuid}.mobileprovision`)
  expect(installed).toMatchObject({ teamId: "TESTTEAM", profileUuid: uuid })
  expect(statSync(profile).mode & 0o777).toBe(0o600)
  expect(searchList).toEqual([installed.keychain, "/original.keychain"])
  await installed.cleanup()
  await installed.cleanup()
  expect(existsSync(profile)).toBe(false)
  expect(existsSync(installed.keychain)).toBe(false)
  expect(searchList).toEqual(["/original.keychain"])
})

test("App ID names use only the characters Apple accepts", async () => {
  const { appIdName } = await import("../../src/core/credentials/ios")
  expect(appIdName("dev.shipdeck.test")).toBe("ShipDeck dev shipdeck test")
  expect(appIdName("com.my-app_x.Ios")).toMatch(/^[A-Za-z0-9 ]+$/)
})
