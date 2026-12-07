import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assertSafeName, defaultKeyStore, fileKeyStore, openVault } from "../../src/core/vault"

const tmp = () => mkdtempSync(join(tmpdir(), "shipdeck-vault-"))

test("stores entries encrypted and reads them back", async () => {
  const dir = tmp()
  const vault = await openVault(dir, fileKeyStore(dir))
  await vault.put("com.harbortide.app", "keystore", "super secret bytes", {
    kind: "keystore",
    info: { alias: "upload" },
  })
  const raw = readFileSync(join(dir, "com.harbortide.app", "keystore.age"), "utf8")
  expect(raw).not.toContain("super secret bytes")
  expect(raw.startsWith("age-encryption.org/v1")).toBe(true)
  expect(await vault.getText("com.harbortide.app", "keystore")).toBe("super secret bytes")
  expect(vault.list("com.harbortide.app").map((e) => [e.name, e.kind, e.info?.alias])).toEqual([
    ["keystore", "keystore", "upload"],
  ])
})

test("the identity and entries are private to the user", async () => {
  const dir = tmp()
  const vault = await openVault(dir, fileKeyStore(dir))
  await vault.put("app", "p8", "k", { kind: "store-key" })
  expect(statSync(join(dir, "identity.txt")).mode & 0o777).toBe(0o600)
  expect(statSync(join(dir, "app", "p8.age")).mode & 0o777).toBe(0o600)
  expect(statSync(dir).mode & 0o777).toBe(0o700)
})

test("reopening uses the same identity", async () => {
  const dir = tmp()
  const a = await openVault(dir, fileKeyStore(dir))
  await a.put("app", "secret", "value", { kind: "env" })
  const b = await openVault(dir, fileKeyStore(dir))
  expect(b.recipient).toBe(a.recipient)
  expect(await b.getText("app", "secret")).toBe("value")
})

test("rejects names that could escape the vault", () => {
  for (const bad of ["../x", "a/b", "", ".hidden", "a..b"]) expect(() => assertSafeName("name", bad)).toThrow()
  expect(() => assertSafeName("scope", "com.harbortide.app")).not.toThrow()
})

test("remove deletes the entry and its index row", async () => {
  const vault = await openVault(tmp())
  await vault.put("app", "one", "1", { kind: "env" })
  vault.remove("app", "one")
  expect(vault.has("app", "one")).toBe(false)
  expect(vault.list("app")).toEqual([])
})

test("CI can supply the key in SHIPDECK_VAULT_KEY", async () => {
  const dir = tmp()
  await openVault(dir, fileKeyStore(dir))
  const key = await fileKeyStore(dir).get()
  const env = { SHIPDECK_VAULT_KEY: key ?? "" }
  const store = await defaultKeyStore(tmp(), env)
  expect(store.kind).toBe("env")
  expect(await store.get()).toBe(key)
  await expect(defaultKeyStore(tmp(), { SHIPDECK_VAULT_KEY: "not-a-key" })).rejects.toThrow("not an age identity")
})

test("an existing key file keeps being used", async () => {
  const dir = tmp()
  await openVault(dir, fileKeyStore(dir))
  expect((await defaultKeyStore(dir, {})).kind).toBe("file")
})

test("a vault reports where its key is kept", async () => {
  const dir = tmp()
  let saved: string | null = null
  const memory = {
    kind: "keychain" as const,
    get: async () => saved,
    set: async (v: string) => {
      saved = v
    },
  }
  const vault = await openVault(dir, memory)
  expect(vault.keyStore).toBe("keychain")
  expect(saved).toMatch(/^AGE-SECRET-KEY-1/)
  await vault.put("app", "x", "secret", { kind: "env" })
  const again = await openVault(dir, memory)
  expect(await again.getText("app", "x")).toBe("secret")
})
