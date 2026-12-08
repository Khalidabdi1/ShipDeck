import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { generateX25519Identity } from "age-encryption"
import { run, VERSION } from "../src/cli/run"
import { openStore } from "../src/core/store"
import { readBaseline } from "../src/core/updates/fingerprint"
import { openUpdateStore } from "../src/core/updates/workflow"

const cli = fileURLToPath(new URL("../src/cli/main.ts", import.meta.url))

async function command(root: string, settings: Record<string, string | undefined>, ...args: string[]) {
  const child = Bun.spawn([process.execPath, cli, ...args], {
    cwd: root,
    env: settings,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, stdout, stderr }
}

test("--version prints the package version", async () => {
  expect(typeof VERSION).toBe("string")
  expect(await run(["--version"])).toBe(0)
})

test.each([
  [],
  ["-p", "windows", "--profile", "production"],
  ["-p", "ios"],
  ["--profile", "production"],
  ["-p", "all", "--profile"],
  ["-p", "android", "--profile", "production", "--submit"],
])("build returns 2 for invalid arguments %j", async (...args) => {
  expect(await run(["build", ...args])).toBe(2)
})

for (const args of [
  ["update", "--channel", "preview", "--platform", "web"],
  ["update", "--channel", "../preview"],
  ["update", "rollback", "--channel", "preview", "--message", "irrelevant"],
  ["update", "rollout", "--channel", "preview", "101"],
  ["update", "rollout", "--channel", "preview", "1.5"],
  ["serve", "--port", "65536"],
  ["serve", "--host", "http://localhost"],
  ["env", "set", "KEY", "value"],
  ["env", "set", "EXPO_PUBLIC_KEY", "value", "--profile", "preview", "--secret"],
  ["env", "rm", "invalid-name", "--profile", "preview"],
  ["env", "list", "--secret"],
  ["env", "pull", "--profile", "preview", "extra"],
  ["ci", "init", "--platforms", "ios,web"],
  ["ci", "init", "--profile", "un valid"],
  ["status", "unexpected"],
]) {
  test(`project commands return 2 for invalid arguments ${args.join(" ")}`, async () => {
    expect(await run(args)).toBe(2)
  })
}

test.each(["update", "serve", "env", "ci", "status"])("%s has help outside a project", async (command) => {
  expect(await run([command, "--help"])).toBe(0)
})

test("CLI Env, Status and CI use project config without exposing vault secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "shipdeck-cli-"))
  const settings = {
    ...process.env,
    SHIPDECK_HOME: join(root, "home"),
    SHIPDECK_VAULT_KEY: await generateX25519Identity(),
  }
  const call = (...args: string[]) => command(root, settings, ...args)
  try {
    await writeFile(join(root, "app.json"), JSON.stringify({ expo: { name: "CLI test" } }))
    await writeFile(join(root, "package.json"), "{}")
    await writeFile(
      join(root, "shipdeck.json"),
      JSON.stringify({
        profiles: { preview: { channel: "preview" } },
        runners: [],
        updates: { storage: "folder:updates", url: "https://updates.example.test" },
        notify: [{ url: "https://example.test/fixture-webhook-secret" }],
      }),
    )
    const secret = "fixture-secret-value"
    expect((await call("env", "set", "TOKEN", secret, "--secret", "--profile", "preview")).code).toBe(0)
    expect((await call("env", "set", "EXPO_PUBLIC_NAME", "harbor", "--profile", "preview")).code).toBe(0)
    const listed = await call("env", "list", "--json")
    expect(listed.code).toBe(0)
    expect(listed.stdout).not.toContain(secret)
    expect(JSON.parse(listed.stdout)).toContainEqual({
      name: "TOKEN",
      values: { preview: null },
      secret: true,
      secretProfiles: ["preview"],
      used: "build",
    })
    const status = await call("status", "--json")
    expect(status.code).toBe(0)
    expect(status.stdout).not.toContain(secret)
    expect(status.stdout).not.toContain("fixture-webhook-secret")
    expect(JSON.parse(status.stdout)).toMatchObject({
      project: { name: "CLI test" },
      env: JSON.parse(listed.stdout),
      channels: [{ name: "preview" }],
    })
    expect((await call("env", "pull", "--profile", "preview", "--json")).code).toBe(0)
    expect(await readFile(join(root, ".env.preview"), "utf8")).toContain(`TOKEN=${secret}`)
    expect((await call("env", "rm", "TOKEN", "--profile", "preview")).code).toBe(0)
    expect((await call("env", "--json")).stdout).not.toContain("TOKEN")

    const workflow = await call("ci", "init", "--platforms", "android", "--profile", "preview", "--json")
    expect(workflow.code).toBe(0)
    const path = join(root, ".github", "workflows", "shipdeck.yml")
    expect(JSON.parse(workflow.stdout)).toEqual({ path: await realpath(path) })
    expect(await readFile(path, "utf8")).toContain("build -p android --profile preview")
    expect((await call("ci", "init")).code).toBe(1)
    expect((await call("ci", "init", "--force")).code).toBe(0)

    expect((await call("update", "--channel", "production")).code).toBe(1)
    const missing = await call("update", "--channel", "preview", "--platform", "android")
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain("No saved fingerprint")
    expect((await call("update", "rollout", "--channel", "preview", "50")).code).toBe(1)
    expect((await call("update", "rollback", "--channel", "preview")).code).toBe(1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)

test.skipIf(process.platform === "win32")(
  "CLI build saves a baseline and update publishes, rolls out, rolls back and blocks",
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "shipdeck-cli-update-")))
    const settings = { ...process.env, SHIPDECK_HOME: join(root, "home"), SHIPDECK_TEST_HASH: "original" }
    const call = (...args: string[]) => command(root, settings, ...args)
    try {
      const bin = join(root, "node_modules", ".bin")
      const android = join(root, "android")
      await Promise.all([mkdir(bin, { recursive: true }), mkdir(android)])
      await writeFile(join(root, "app.json"), '{"expo":{"version":"1.0.0","runtimeVersion":"1.0.0"}}')
      await writeFile(join(root, "package.json"), "{}")
      await writeFile(
        join(root, "shipdeck.json"),
        JSON.stringify({
          profiles: { preview: { channel: "preview" } },
          runners: [],
          updates: { storage: "folder:.shipdeck/files", url: "https://updates.example.test" },
          notify: [{ url: "vault:missing-target" }],
        }),
      )
      await writeFile(
        join(android, "gradlew"),
        `#!/bin/sh
mkdir -p app/build/outputs/bundle/release
printf bundle > app/build/outputs/bundle/release/test.aab
`,
        { mode: 0o700 },
      )
      await writeFile(
        join(bin, "fingerprint"),
        `#!/bin/sh
test "$1 $2 $3" = "fingerprint:generate --platform android" || exit 2
printf '{"hash":"%s","sources":[{"type":"contents","id":"expoConfig","hash":"%s","contents":"fixture-must-not-be-saved"}]}' "$SHIPDECK_TEST_HASH" "$SHIPDECK_TEST_HASH"
`,
        { mode: 0o700 },
      )
      await writeFile(
        join(bin, "expo"),
        `#!/bin/sh
if [ "$1" = config ]; then
  printf '{"version":"1.0.0","runtimeVersion":"1.0.0"}'
  exit
fi
test "$1 $2 $3 $4" = "export --platform android --output-dir" || exit 2
mkdir -p "$5"
printf bundle > "$5/android.hbc"
printf '{"fileMetadata":{"android":{"bundle":"android.hbc","assets":[]}}}' > "$5/metadata.json"
`,
        { mode: 0o700 },
      )
      const result = await call("build", "-p", "android", "--profile", "preview", "--json")
      expect(result.code).toBe(0)
      const buildId = JSON.parse(result.stdout).id
      expect(await readBaseline(root, buildId)).toEqual({
        buildNumber: 1,
        fingerprint: "original",
        platform: "android",
        sources: [{ type: "contents", id: "expoConfig", hash: "original" }],
      })
      const publish = (message: string) =>
        call("update", "--channel", "preview", "--platform", "android", "--message", message, "--json")
      const first = await publish("first")
      expect(first.code).toBe(0)
      expect((await publish("second")).code).toBe(0)
      const rollout = await call("update", "rollout", "--channel", "preview", "25", "--json")
      expect(rollout.code).toBe(0)
      expect(JSON.parse(rollout.stdout)).toEqual({ channel: "preview", rolloutPercent: 25 })
      const rollback = await call("update", "rollback", "--channel", "preview", "--json")
      expect(rollback.code).toBe(0)
      expect(JSON.parse(rollback.stdout)).toMatchObject({ message: `Roll back to ${JSON.parse(first.stdout).id}` })

      settings.SHIPDECK_TEST_HASH = "changed"
      const blocked = await publish("blocked")
      expect(blocked.code).toBe(1)
      expect(JSON.parse(blocked.stdout)).toMatchObject({
        blocked: { changes: [{ kind: "modified", label: "expoConfig" }] },
      })
      const updates = openUpdateStore(root)
      try {
        expect(updates.listUpdates()).toHaveLength(3)
      } finally {
        updates.close()
      }
      const buildStore = openStore(join(settings.SHIPDECK_HOME, "shipdeck.db"))
      try {
        buildStore.insertBuild({
          os: "android",
          state: "ok",
          runner: "local",
          profile: "preview",
          projectRoot: root,
          version: "1.0.0",
          buildNumber: 2,
          by: { kind: "human", name: "you" },
          commit: "",
          branch: "",
          steps: [],
          createdAt: Date.now(),
          finishedAt: Date.now() + 1000,
        })
      } finally {
        buildStore.close()
      }
      expect((await publish("newest baseline is missing")).stderr).toContain(
        "No saved fingerprint for the newest successful android build",
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
  30_000,
)
