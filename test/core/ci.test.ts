import { afterEach, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type CiOptions, ciWorkflow, writeCiWorkflow } from "../../src/core/ci"

const dirs: string[] = []
const options: CiOptions = {
  platforms: ["android", "ios"],
  runnerLabels: { android: "shipdeck-android", ios: ["macOS", "local-mac"] },
  publishUpdate: true,
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

test("routes tag builds and main preview updates to self-hosted runners", () => {
  const workflow = ciWorkflow(options)
  expect(workflow).toContain('tags: ["v*"]\n    branches: ["main"]')
  expect(workflow).toContain("build-android:\n    if: github.ref_type == 'tag'")
  expect(workflow).toContain('runs-on: ["self-hosted","shipdeck-android"]')
  expect(workflow).toContain('runs-on: ["self-hosted","macOS","local-mac"]')
  expect(workflow).toContain("actions/checkout@v5")
  expect(workflow).toContain("actions/setup-node@v4")
  expect(workflow).toContain("npm ci")
  expect(workflow).toContain("npx shipdeck-cli build -p ios --profile production")
  expect(workflow).toContain("npx shipdeck-cli build -p android --profile production")
  expect(workflow).toContain("publish-update:\n    if: github.ref_type == 'branch'")
  expect(workflow).toContain("npx shipdeck-cli update --channel preview")
  expect(workflow.match(/SHIPDECK_VAULT_KEY:/g)?.length).toBe(3)
  expect(workflow).toContain(`SHIPDECK_VAULT_KEY: \${{ secrets.SHIPDECK_VAULT_KEY }}`)
  expect(workflow).not.toContain("--submit")
})

test("supports custom triggers and channels and rejects unsafe workflow substitutions", () => {
  const workflow = ciWorkflow({
    platforms: ["ios"],
    profile: "internal",
    triggers: { tags: ["app-*"], branches: ["release/*"] },
  })
  expect(workflow).toContain('tags: ["app-*"]\n    branches: ["release/*"]')
  expect(workflow).toContain("build -p ios --profile internal")
  expect(workflow).not.toContain("publish-update")
  expect(ciWorkflow({ ...options, publishUpdate: "staging" })).toContain("update --channel staging")
  expect(() => ciWorkflow({ ...options, profile: "prod; command" })).toThrow("Invalid CI profile or channel")
  expect(() => ciWorkflow({ ...options, publishUpdate: "production" })).toThrow("human approval")
})

test("writes the workflow once and replaces it only with force", async () => {
  const root = await mkdtemp(join(tmpdir(), "shipdeck-ci-"))
  dirs.push(root)
  const other = { platforms: ["android"], profile: "internal" } satisfies CiOptions
  const path = await writeCiWorkflow(root, options)
  expect(path).toBe(join(root, ".github", "workflows", "shipdeck.yml"))
  await expect(writeCiWorkflow(root, other)).rejects.toThrow("already exists")
  expect(await readFile(path, "utf8")).toBe(ciWorkflow(options))
  await writeCiWorkflow(root, other, { force: true })
  expect(await readFile(path, "utf8")).toBe(ciWorkflow(other))
})
