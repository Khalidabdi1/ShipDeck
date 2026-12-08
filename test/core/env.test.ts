import { afterEach, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readConfig, writeConfig } from "../../src/core/config"
import { deleteEnv, listEnv, pullEnv, resolveEnv, setEnv } from "../../src/core/env"
import { fileKeyStore, openVault } from "../../src/core/vault"

const dirs: string[] = []
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "shipdeck-env-"))
  dirs.push(root)
  const path = join(root, "vault")
  const vault = await openVault(path, fileKeyStore(path))
  const config = { runners: [], profiles: { base: {}, preview: { extends: "base" }, production: { extends: "base" } } }
  await writeConfig(root, config)
  return { root, config, vault }
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

test("stores profile public values in config and keeps secret values masked", async () => {
  const context = await fixture()
  const token = { ...context, name: "_TOKEN", profile: "base" }
  await setEnv({ ...token, secret: true, value: "fixture-private-value" })
  await setEnv({ ...token, profile: "production", secret: true, value: "production-only" })
  await setEnv({ ...token, name: "EXPO_PUBLIC_API", secret: false, value: "https://api.example.test" })

  const { root, config, vault } = context
  expect(await readFile(join(root, "shipdeck.json"), "utf8")).not.toContain("fixture-private-value")
  expect((await readConfig(root)).profiles.base?.env).toEqual({ EXPO_PUBLIC_API: "https://api.example.test" })
  expect(listEnv(root, config, vault)).toContainEqual({
    name: "_TOKEN",
    values: { base: null, preview: null, production: null },
    secret: true,
    secretProfiles: ["base", "preview", "production"],
    used: "build",
  })
  expect(listEnv(root, config, vault)).toContainEqual({
    name: "EXPO_PUBLIC_API",
    values: {
      base: "https://api.example.test",
      preview: "https://api.example.test",
      production: "https://api.example.test",
    },
    secret: false,
    used: "build+ota",
  })
  expect((await resolveEnv("production", context))._TOKEN).toBe("production-only")
  await deleteEnv({ ...token, profile: "production" })
  expect((await resolveEnv("production", context))._TOKEN).toBe("fixture-private-value")
  const other = await fixture()
  expect(await resolveEnv("base", { ...other, vault })).toEqual({})
})

test("validates names and removes stale copies when switching storage", async () => {
  const context = await fixture()
  const entry = { ...context, profile: "preview", name: "VARIABLE", value: "public" }
  await expect(setEnv({ ...entry, name: "bad-name", secret: false })).rejects.toThrow(
    "Invalid environment variable name",
  )
  await expect(setEnv({ ...entry, name: "EXPO_PUBLIC_API", secret: true })).rejects.toThrow("cannot be secret")
  await setEnv({ ...entry, secret: false })
  await setEnv({ ...entry, value: "private", secret: true })
  expect((await readConfig(context.root)).profiles.preview?.env).toEqual({})
  expect(await resolveEnv("preview", context)).toEqual({ VARIABLE: "private" })
  await setEnv({ ...entry, value: "updated", secret: false })
  expect(await resolveEnv("preview", context)).toEqual({ VARIABLE: "updated" })
  await deleteEnv(entry)
  expect(await resolveEnv("preview", context)).toEqual({})
})

test("exports a private dotenv file and preserves existing ignore entries", async () => {
  const { root } = await fixture()
  const ignore = join(root, ".gitignore")
  const path = join(root, ".env.preview")
  await writeFile(ignore, "node_modules/\n!.env.preview")
  await writeFile(path, "old", { mode: 0o644 })
  const values = { PUBLIC_URL: "https://example.test", PRIVATE: "line 1 # $HOME\nline 2", EMPTY: "" }
  expect(await pullEnv(root, "preview", values)).toBe(path)
  expect(await pullEnv(root, "preview", values)).toBe(path)
  expect(await readFile(path, "utf8")).toBe(
    "PUBLIC_URL=https://example.test\nPRIVATE='line 1 # $HOME\nline 2'\nEMPTY=\n",
  )
  if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600)
  expect(await readFile(ignore, "utf8")).toBe("node_modules/\n!.env.preview\n/.env.preview\n")
  await expect(pullEnv(root, "../escape", values)).rejects.toThrow("Invalid profile")
})
