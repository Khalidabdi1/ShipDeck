import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Os } from "./model"

export interface CiOptions {
  platforms: readonly Os[]
  profile?: string
  runnerLabels?: Partial<Record<Os, string | readonly string[]>>
  triggers?: { tags?: readonly string[]; branches?: readonly string[] }
  publishUpdate?: boolean | string
}

function commandValue(value: string): string {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value)) throw new Error("Invalid CI profile or channel.")
  return value
}

function yamlList(values: readonly string[], field: string): string {
  const invalid = values.some(
    (value) => !value.trim() || [...value].some((char) => char.charCodeAt(0) < 32) || value.includes("${{"),
  )
  if (invalid) {
    throw new Error(`Invalid CI ${field}.`)
  }
  return JSON.stringify(values)
}

function runnerFor(platform: Os, labels: CiOptions["runnerLabels"]): string {
  const runner = labels?.[platform] ?? `shipdeck-${platform}`
  return yamlList([...new Set(["self-hosted", ...(typeof runner === "string" ? [runner] : runner)])], "runner label")
}

// Only ShipDeck receives the vault identity. Checkout and dependency installation run without it.
const vaultEnv = ["        env:", `          SHIPDECK_VAULT_KEY: \${{ secrets.SHIPDECK_VAULT_KEY }}`]

function job(name: string, runner: string, command: string, refType?: "branch" | "tag"): string[] {
  return [
    `  ${name}:`,
    ...(refType ? [`    if: github.ref_type == '${refType}'`] : []),
    `    runs-on: ${runner}`,
    "    steps:",
    "      - uses: actions/checkout@v5",
    "        with:",
    "          persist-credentials: false",
    "      - uses: actions/setup-node@v4",
    "        with:",
    '          node-version: "22"',
    "      - run: npm ci",
    `      - run: npx shipdeck-cli ${command}`,
    ...vaultEnv,
  ]
}

/** Generate tag builds and optional branch updates on the runners selected in CI init. */
export function ciWorkflow({
  platforms,
  profile = "production",
  runnerLabels,
  triggers,
  publishUpdate,
}: CiOptions): string {
  const selected = [...new Set(platforms)]
  const updateChannel = publishUpdate ? commandValue(publishUpdate === true ? "preview" : publishUpdate) : undefined
  if (!selected.length || selected.some((platform) => platform !== "ios" && platform !== "android")) {
    throw new Error("Select at least one supported CI build platform.")
  }
  if (updateChannel?.toLowerCase() === "production") {
    throw new Error("Production updates require human approval. Select a CI preview channel.")
  }

  const tags = triggers?.tags ?? ["v*"]
  const branches = triggers?.branches ?? (updateChannel ? ["main"] : [])
  if ((!tags.length && !branches.length) || (updateChannel && !branches.length)) {
    throw new Error("A CI workflow needs push triggers and updates need a branch trigger.")
  }

  const profileArg = commandValue(profile)
  const lines = [
    "name: ShipDeck",
    "on:",
    "  push:",
    ...(tags.length ? [`    tags: ${yamlList(tags, "tag trigger")}`] : []),
    ...(branches.length ? [`    branches: ${yamlList(branches, "branch trigger")}`] : []),
    "permissions:",
    "  contents: read",
    "jobs:",
  ]
  if (tags.length || !updateChannel) {
    for (const platform of selected) {
      lines.push(
        ...job(
          `build-${platform}`,
          runnerFor(platform, runnerLabels),
          `build -p ${platform} --profile ${profileArg}`,
          updateChannel ? "tag" : undefined,
        ),
      )
    }
  }
  const updatePlatform = selected.find((platform) => platform === "android") ?? selected[0]
  if (updateChannel && updatePlatform) {
    lines.push(
      ...job("publish-update", runnerFor(updatePlatform, runnerLabels), `update --channel ${updateChannel}`, "branch"),
    )
  }
  return `${lines.join("\n")}\n`
}

/** Create the workflow exclusively unless the caller explicitly requests replacement. */
export async function writeCiWorkflow(root: string, options: CiOptions, { force = false } = {}): Promise<string> {
  const contents = ciWorkflow(options)
  const path = join(root, ".github", "workflows", "shipdeck.yml")
  const dir = dirname(path)
  await mkdir(dir, { recursive: true })
  if (!force) {
    try {
      await writeFile(path, contents, { flag: "wx" })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error(".github/workflows/shipdeck.yml already exists. Use --force to replace it.")
      }
      throw error
    }
  } else {
    const temp = await mkdtemp(join(dir, ".shipdeck-"))
    try {
      const file = join(temp, "shipdeck.yml")
      await writeFile(file, contents)
      await rename(file, path)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }
  return path
}
