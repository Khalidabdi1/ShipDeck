import { existsSync } from "node:fs"
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { z } from "zod"
import type { BlockedPublish, Os } from "../model"

// Expo can return raw configuration in "contents". Keep only diff metadata on disk.
const hashedPath = {
  hash: z.string().nullable(),
  filePath: z.string().min(1),
}
const sourceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("file"), ...hashedPath }),
  z.object({ type: z.literal("dir"), ...hashedPath }),
  z.object({ type: z.literal("contents"), id: z.string().min(1), hash: z.string().nullable() }),
  z.object({
    type: z.literal("package"),
    hash: z.string().nullable(),
    name: z.string().min(1),
    version: z.string().optional(),
    filePath: z.string().optional(),
  }),
])
const fingerprintSchema = z.object({ hash: z.string().min(1), sources: z.array(sourceSchema) })
const baselineSchema = z.object({
  buildNumber: z.number().int(),
  platform: z.enum(["ios", "android"]).optional(),
  fingerprint: z.string().min(1),
  sources: z.array(sourceSchema).optional(),
})

export type FingerprintSource = z.infer<typeof sourceSchema>
export type ProjectFingerprint = z.infer<typeof fingerprintSchema>
export type FingerprintBaseline = z.infer<typeof baselineSchema>

type SpawnFingerprint = (
  argv: string[],
  options: {
    cwd: string
    env?: Record<string, string | undefined>
    stdin: "ignore"
    stdout: "pipe"
    stderr: "ignore"
    timeout: number
    killSignal: "SIGKILL"
  },
) => { stdout: ReadableStream<Uint8Array>; exited: Promise<number> }

function fingerprintExecutable(root: string): string | undefined {
  const bin = resolve(root, "node_modules", ".bin")
  const suffix = process.platform === "win32" ? ".cmd" : ""
  return ["fingerprint", "expo-fingerprint"].map((name) => join(bin, name + suffix)).find((path) => existsSync(path))
}

export function hasFingerprintTool(root: string): boolean {
  return Boolean(
    fingerprintExecutable(root) || existsSync(join(root, "node_modules", "@expo", "fingerprint", "package.json")),
  )
}

/** Use the project's Expo version so the guard compares hashes from the same toolchain. */
export async function projectFingerprint(
  root: string,
  spawn: SpawnFingerprint = (argv, options) => Bun.spawn(argv, options),
  { env, platform }: { env?: Record<string, string | undefined>; platform?: Os } = {},
): Promise<ProjectFingerprint> {
  const executable = fingerprintExecutable(root)
  if (!executable) throw new Error("Install project dependencies to run the Expo fingerprint command.")
  const argv = [executable, "fingerprint:generate"]
  if (platform) argv.push("--platform", platform)

  const child = spawn(argv, {
    cwd: root,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 120_000,
    killSignal: "SIGKILL",
  })
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  if (code !== 0) throw new Error(`Expo fingerprint exited with status ${code}.`)
  try {
    return fingerprintSchema.parse(JSON.parse(stdout))
  } catch {
    throw new Error("Expo fingerprint returned invalid JSON or fingerprint data.")
  }
}

function describe(source: FingerprintSource) {
  const path = "filePath" in source ? (source.filePath?.replaceAll("\\", "/").replace(/^\.\//, "") ?? "") : ""
  const fromModules = path.split(/(?:^|\/)node_modules\//).at(-1)
  const packageName = fromModules !== path ? fromModules?.match(/^(?:@[^/]+\/)?[^/]+/)?.[0] : undefined
  const key = source.type === "package" ? source.name : source.type === "contents" ? source.id : path
  const label = source.type === "package" ? source.name : (packageName ?? key)
  const detail =
    source.type === "package" || packageName
      ? "native module"
      : /^(?:appConfig(?::|$)|expoConfig(?::|$)|app\.(?:json|config\.[^/]+)$)/i.test(label)
        ? "app config"
        : "native file"
  return { key: `${source.type}:${key}`, label, detail }
}

/** Match Expo sources by identity so a hash change is reported as a modification. */
export function fingerprintDiff(
  a: ProjectFingerprint | readonly FingerprintSource[],
  b: ProjectFingerprint | readonly FingerprintSource[],
): BlockedPublish["changes"] {
  const before = "sources" in a ? a.sources : a
  const after = "sources" in b ? b.sources : b
  const previous = new Map<string, FingerprintSource[]>()
  for (const source of before) {
    if (source.hash === null) continue
    const { key } = describe(source)
    const group = previous.get(key) ?? []
    group.push(source)
    previous.set(key, group)
  }

  // The same package can contribute several sources. Pair unchanged hashes before
  // comparing the remainder so a different source order does not create a false diff.
  const unmatched = after.filter((source) => {
    if (source.hash === null) return false
    const group = previous.get(describe(source).key)
    const index = group?.findIndex((old) => old.hash === source.hash) ?? -1
    if (index < 0) return true
    group?.splice(index, 1)
    return false
  })
  const changes: BlockedPublish["changes"] = unmatched.map((source) => {
    const { key, label, detail } = describe(source)
    const old = previous.get(key)?.shift()
    return { kind: old ? "modified" : "added", label, detail }
  })
  for (const group of previous.values()) {
    for (const source of group) {
      const { label, detail } = describe(source)
      changes.push({ kind: "removed", label, detail })
    }
  }
  return changes
}

function nextPatch(runtimeVersion: string): string {
  const version = /^(\d+\.\d+\.)(\d+)(?:[-+].*)?$/.exec(runtimeVersion)
  // Expo also permits opaque runtime identifiers. Preserve them when there is no numeric patch.
  return version?.[2] === undefined ? runtimeVersion : `${version[1]}${BigInt(version[2]) + 1n}`
}

/** Fail closed on tool errors and return the blocked publish view when native code differs. */
export async function checkPublish({
  root,
  channel,
  runtimeVersion,
  baseline,
  current,
}: {
  root: string
  channel: string
  runtimeVersion: string
  baseline: FingerprintBaseline
  current?: ProjectFingerprint
}): Promise<BlockedPublish | undefined> {
  const fingerprint = current ?? (await projectFingerprint(root))
  if (fingerprint.hash === baseline.fingerprint) return undefined
  return {
    channel,
    runtimeVersion,
    baselineBuildNumber: baseline.buildNumber,
    baselineFingerprint: baseline.fingerprint,
    currentFingerprint: fingerprint.hash,
    steps: [
      { name: "JS bundle exported", state: "ok" },
      { name: "Manifest signed with update key", state: "ok" },
      { name: `Native fingerprint matches runtime ${runtimeVersion}`, state: "failed", note: "blocked" },
    ],
    changes: baseline.sources ? fingerprintDiff(baseline.sources, fingerprint.sources) : [],
    nextVersion: nextPatch(runtimeVersion),
  }
}

export function baselinePath(root: string, buildId: string | number): string {
  const id = String(buildId)
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid build ID.")
  return join(root, ".shipdeck", "fingerprints", `${id}.json`)
}

/** Save only after a successful build so failed attempts cannot become a publish baseline. */
export async function saveBaseline(
  root: string,
  buildId: string | number,
  baseline: FingerprintBaseline,
): Promise<void> {
  const parsed = baselineSchema.safeParse(baseline)
  if (!parsed.success) throw new Error("Invalid build fingerprint baseline.")
  const path = baselinePath(root, buildId)
  await mkdir(dirname(path), { recursive: true })
  const temp = await mkdtemp(join(dirname(path), ".baseline-"))
  try {
    const file = join(temp, "baseline.json")
    await writeFile(file, `${JSON.stringify(parsed.data)}\n`, { mode: 0o600 })
    await rename(file, path)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function readBaseline(root: string, buildId: string | number): Promise<FingerprintBaseline | undefined> {
  const file = Bun.file(baselinePath(root, buildId))
  try {
    return baselineSchema.parse(await file.json())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw new Error("Invalid build fingerprint baseline.")
  }
}
