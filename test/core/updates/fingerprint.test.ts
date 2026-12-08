import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  baselinePath,
  checkPublish,
  fingerprintDiff,
  type ProjectFingerprint,
  projectFingerprint,
  readBaseline,
  saveBaseline,
} from "../../../src/core/updates/fingerprint"

const dirs: string[] = []
async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "shipdeck-fingerprint-"))
  dirs.push(root)
  return root
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

test("uses only the project's fingerprint binaries and strips raw Expo config", async () => {
  const root = await tempRoot()
  const bin = join(root, "node_modules", ".bin")
  await mkdir(bin, { recursive: true })
  const suffix = process.platform === "win32" ? ".cmd" : ""
  const fallback = join(bin, `expo-fingerprint${suffix}`)
  const preferred = join(bin, `fingerprint${suffix}`)
  await writeFile(fallback, "")
  const raw = { hash: "abc", sources: [{ type: "contents", id: "expoConfig", hash: "123", contents: "private" }] }
  const paths: string[] = []
  const spawn: NonNullable<Parameters<typeof projectFingerprint>[1]> = ([path, command], options) => {
    expect(command).toBe("fingerprint:generate")
    expect(options).toMatchObject({ cwd: root, stdin: "ignore", timeout: 120_000 })
    paths.push(path ?? "")
    return { stdout: new Response(JSON.stringify(raw)).body ?? new ReadableStream(), exited: Promise.resolve(0) }
  }
  expect(await projectFingerprint(root, spawn)).toEqual({
    hash: "abc",
    sources: [{ type: "contents", id: "expoConfig", hash: "123" }],
  })
  await writeFile(preferred, "")
  await projectFingerprint(root, spawn)
  expect(paths).toEqual([fallback, preferred])
  await expect(
    projectFingerprint(root, () => ({
      stdout: new ReadableStream({ start: (controller) => controller.close() }),
      exited: Promise.resolve(1),
    })),
  ).rejects.toThrow("status 1")
})

test("compares native source identity and returns the blocked publish model", async () => {
  const before: ProjectFingerprint = {
    hash: "old",
    sources: [
      { type: "dir", filePath: "ios", hash: "one" },
      { type: "contents", id: "expoConfig:ios", hash: "two" },
      { type: "dir", filePath: "node_modules/@example/old/android", hash: "three" },
    ],
  }
  const after: ProjectFingerprint = {
    hash: "new",
    sources: [
      { type: "dir", filePath: "ios", hash: "one" },
      { type: "contents", id: "expoConfig:ios", hash: "changed" },
      { type: "package", name: "expo-camera", version: "17.0.2", hash: "four" },
      { type: "file", filePath: "android/app/build.gradle", hash: "five" },
    ],
  }
  const changes: ReturnType<typeof fingerprintDiff> = [
    { kind: "modified", label: "expoConfig:ios", detail: "app config" },
    { kind: "added", label: "expo-camera", detail: "native module" },
    { kind: "added", label: "android/app/build.gradle", detail: "native file" },
    { kind: "removed", label: "@example/old", detail: "native module" },
  ]
  expect(fingerprintDiff(before, after)).toEqual(changes)
  const options = {
    root: await tempRoot(),
    channel: "production",
    runtimeVersion: "2.4.9",
    baseline: { buildNumber: 118, fingerprint: before.hash, sources: before.sources },
  }
  expect(await checkPublish({ ...options, current: before })).toBeUndefined()
  expect(await checkPublish({ ...options, current: after })).toEqual({
    channel: "production",
    runtimeVersion: "2.4.9",
    baselineBuildNumber: 118,
    baselineFingerprint: "old",
    currentFingerprint: "new",
    nextVersion: "2.4.10",
    steps: [
      { name: "JS bundle exported", state: "ok" },
      { name: "Manifest signed with update key", state: "ok" },
      { name: "Native fingerprint matches runtime 2.4.9", state: "failed", note: "blocked" },
    ],
    changes,
  })
})

test("round trips build baselines and accepts older baselines without sources", async () => {
  const root = await tempRoot()
  expect(await readBaseline(root, 43)).toBeUndefined()
  const source = { type: "contents" as const, id: "expoConfig", hash: "s", contents: "private" }
  const baseline = { buildNumber: 119, fingerprint: "build", sources: [source] }
  await saveBaseline(root, 43, baseline)
  const path = baselinePath(root, 43)
  expect(path).toBe(join(root, ".shipdeck", "fingerprints", "43.json"))
  expect(await readFile(path, "utf8")).not.toContain("private")
  expect(await readBaseline(root, 43)).toEqual({
    buildNumber: 119,
    fingerprint: "build",
    sources: [{ type: "contents", id: "expoConfig", hash: "s" }],
  })
  await saveBaseline(root, "older", { buildNumber: 118, fingerprint: "old" })
  expect(await readBaseline(root, "older")).toEqual({ buildNumber: 118, fingerprint: "old" })
  expect(() => baselinePath(root, "../escape")).toThrow("Invalid build ID")
  await writeFile(path, "broken")
  await expect(readBaseline(root, 43)).rejects.toThrow("Invalid build fingerprint baseline")
})
