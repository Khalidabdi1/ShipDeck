import { createHash, randomUUID } from "node:crypto"
import {
  lstatSync,
  mkdirSync,
  opendirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { cp } from "node:fs/promises"
import { join } from "node:path"

export const cacheKinds = ["gradle", "pods", "derived"] as const

export function cacheHash(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex")
}

export function derivedDataPath(
  cache: string,
  projectRoot: string,
  scheme: string,
  configuration: string,
  sdk: string,
) {
  return join(cache, "derived", cacheHash(projectRoot), `${encodeURIComponent(scheme)}-${configuration}-${sdk}`)
}

/** Count task outcomes that ran or reused work. Skipped and source-free tasks do neither. */
export function gradleCacheReport() {
  let reused = 0
  let total = 0
  return {
    read(line: string) {
      const task = /^> Task :\S+(?: (\S+))?\s*$/.exec(line)
      if (!task || task[1] === "NO-SOURCE" || task[1] === "SKIPPED") return
      total++
      if (task[1] === "FROM-CACHE" || task[1] === "UP-TO-DATE") reused++
    },
    hit: () => total > 0 && reused * 2 >= total,
  }
}

function read(path: string): Buffer | undefined {
  try {
    return readFileSync(path)
  } catch {
    return undefined
  }
}

function matches(path: string, contents: Buffer): boolean {
  return read(path)?.equals(contents) ?? false
}

async function copyPods(source: string, target: string): Promise<void> {
  if (process.platform === "darwin") {
    const clone = Bun.spawn(["/bin/cp", "-cR", source, target], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      timeout: 60_000,
      killSignal: "SIGKILL",
    })
    if ((await clone.exited) === 0) return
    rmSync(target, { recursive: true, force: true })
  }
  await cp(source, target, { recursive: true, verbatimSymlinks: true, force: false, errorOnExist: true })
}

/** CocoaPods must agree with the exact lockfile and Podfile from the last successful install. */
export function podsCache(cache: string, projectRoot: string, ios: string) {
  const entries = join(cache, "pods", cacheHash(projectRoot))
  const latest = join(entries, "latest")
  const lockfile = join(ios, "Podfile.lock")
  const pods = join(ios, "Pods")
  const manifest = join(pods, "Manifest.lock")
  const inputs = () => {
    const lock = read(lockfile)
    const podfile = read(join(ios, "Podfile"))
    if (!lock || !podfile) return
    const key = cacheHash(lock)
    return { lock, key, marker: Buffer.from(`${key} ${cacheHash(podfile)}`) }
  }
  return {
    async reuse() {
      const input = inputs()
      if (!input || !matches(latest, input.marker)) return false
      if (matches(manifest, input.lock)) return true
      // Leave an existing sandbox to CocoaPods to reconcile.
      if (lstatSync(pods, { throwIfNoEntry: false })) return false
      const snapshot = join(entries, input.key)
      if (!matches(join(snapshot, "Manifest.lock"), input.lock)) return false
      const staging = join(ios, `.shipdeck-pods-${randomUUID()}`)
      try {
        await copyPods(snapshot, staging)
        if (!matches(join(staging, "Manifest.lock"), input.lock) || !matches(lockfile, input.lock)) return false
        renameSync(staging, pods)
        return true
      } finally {
        rmSync(staging, { recursive: true, force: true })
      }
    },
    async save() {
      const input = inputs()
      if (!input || !matches(manifest, input.lock)) return
      const snapshot = join(entries, input.key)
      const staging = join(entries, `.tmp-${randomUUID()}`)
      const marker = join(entries, `.tmp-${randomUUID()}`)
      mkdirSync(entries, { recursive: true, mode: 0o700 })
      try {
        await copyPods(pods, staging)
        if (!matches(join(staging, "Manifest.lock"), input.lock) || !matches(lockfile, input.lock)) return
        // Publish the completed copy, then mark it as the most recent successful install.
        rmSync(snapshot, { recursive: true, force: true })
        renameSync(staging, snapshot)
        writeFileSync(marker, input.marker)
        renameSync(marker, latest)
        const older = readdirSync(entries, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name) && entry.name !== input.key)
          .map(({ name }) => join(entries, name))
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
        for (const path of older.slice(1)) rmSync(path, { recursive: true, force: true })
      } finally {
        rmSync(staging, { recursive: true, force: true })
        rmSync(marker, { force: true })
      }
    },
  }
}

/** Bound synchronous disk inspection so it can also run during a deck refresh. */
export function cacheSize(path: string): { bytes: number; partial: boolean } {
  const deadline = performance.now() + 250
  let bytes = 0
  let visited = 0
  function walk(entry: string): boolean {
    if (++visited > 50_000 || performance.now() >= deadline) return false
    try {
      const stat = lstatSync(entry, { throwIfNoEntry: false })
      if (stat?.isFile()) bytes += stat.size
      if (!stat?.isDirectory()) return true
      const dir = opendirSync(entry)
      try {
        for (let child = dir.readSync(); child; child = dir.readSync()) {
          if (!walk(join(entry, child.name))) return false
        }
      } finally {
        dir.closeSync()
      }
      return true
    } catch {
      return false
    }
  }
  const partial = !walk(path)
  return { bytes, partial }
}
