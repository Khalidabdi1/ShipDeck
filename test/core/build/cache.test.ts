import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cacheHash, gradleCacheReport, podsCache } from "../../../src/core/build/cache"

test.each([
  ["", false],
  ["Preparing build\n> Task :app:compile\n> Task :app:bundle", false],
  ["> Task :app:compile FROM-CACHE\n> Task :app:bundle\n> Task :app:merge", false],
  ["> Task :app:compile FROM-CACHE\n> Task :app:merge UP-TO-DATE\n> Task :app:bundle\n> Task :lib:compile", true],
  ["> Task :app:noSources NO-SOURCE\n> Task :app:skip SKIPPED", false],
  ["> Task :app:noSources NO-SOURCE\n> Task :app:skip SKIPPED\n> Task :app:bundle UP-TO-DATE", true],
])("reads Gradle plain console cache outcomes (%j)", (log, hit) => {
  const report = gradleCacheReport()
  for (const line of log.split("\n")) report.read(line)
  expect(report.hit()).toBe(hit)
})

test("Pods require the last installed lock, restore a missing sandbox, and keep two snapshots", async () => {
  const root = mkdtempSync(join(tmpdir(), "shipdeck-pods-test-"))
  try {
    const ios = join(root, "ios")
    const pods = join(ios, "Pods")
    const podfile = join(ios, "Podfile")
    const lock = join(ios, "Podfile.lock")
    const manifest = join(pods, "Manifest.lock")
    const cache = join(root, "cache")
    const snapshots = join(cache, "pods", cacheHash(root))
    const entry = podsCache(cache, root, ios)
    const install = (version: string) => {
      mkdirSync(pods, { recursive: true })
      writeFileSync(lock, version)
      writeFileSync(manifest, version)
      writeFileSync(join(pods, "pod-content"), version)
    }

    install("one")
    writeFileSync(podfile, "pod 'One'")
    expect(await entry.reuse()).toBe(false)
    await entry.save()
    expect(await entry.reuse()).toBe(true)
    writeFileSync(manifest, "stale")
    expect(await entry.reuse()).toBe(false)
    expect(readFileSync(manifest, "utf8")).toBe("stale")
    rmSync(pods, { recursive: true })
    expect(await entry.reuse()).toBe(true)
    expect(readFileSync(join(pods, "pod-content"), "utf8")).toBe("one")
    writeFileSync(podfile, "pod 'Changed'")
    expect(await entry.reuse()).toBe(false)

    install("two")
    await entry.save()
    install("three")
    await entry.save()
    expect(readdirSync(snapshots).sort()).toEqual([cacheHash("two"), cacheHash("three"), "latest"].sort())

    rmSync(pods, { recursive: true })
    writeFileSync(lock, "two")
    expect(await entry.reuse()).toBe(false)
    expect(existsSync(pods)).toBe(false)
    rmSync(lock)
    expect(await entry.reuse()).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
