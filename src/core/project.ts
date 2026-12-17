import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { z } from "zod"
import { detectFramework, legacyExpoProject } from "./frameworks/detect"
import { buildNumber, displayPath } from "./frameworks/metadata"
import { readFrameworkProject } from "./frameworks/read"
import type { Project } from "./model"

export { projectConfigFile } from "./frameworks/detect"

const text = z.string().min(1).optional().catch(undefined)
const appSchema = z.object({
  name: text,
  slug: text,
  sdkVersion: text,
  version: text,
  ios: z
    .object({ bundleIdentifier: text, buildNumber: z.union([z.string(), z.number()]).optional().catch(undefined) })
    .optional()
    .catch(undefined),
  android: z
    .object({ package: text, versionCode: z.number().optional().catch(undefined) })
    .optional()
    .catch(undefined),
})
const packageSchema = z.object({
  name: text,
  version: text,
  dependencies: z.object({ expo: text }).optional().catch(undefined),
  devDependencies: z.object({ expo: text }).optional().catch(undefined),
})

/** Find the nearest supported project, including older static Expo projects. */
export function findProjectRoot(cwd: string): string | undefined {
  let dir = resolve(cwd)
  while (true) {
    if (detectFramework(dir) || legacyExpoProject(dir)) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

function expoMajor(version: string | undefined): string | undefined {
  return version?.match(/^[~^<>= v]*(\d+)(?=\.|\s|$)/)?.[1]
}

/** Assemble project metadata from already loaded Expo configuration and package JSON. */
export function projectFromConfig(root: string, appConfig: unknown, pkgJson: unknown, home: string): Project {
  const projectRoot = resolve(root)
  const wrapped = z.object({ expo: z.unknown().optional() }).safeParse(appConfig)
  const app = appSchema.parse(wrapped.data?.expo ?? appConfig)
  const pkg = packageSchema.parse(pkgJson)
  const sdk = expoMajor(pkg.dependencies?.expo) ?? expoMajor(pkg.devDependencies?.expo) ?? app.sdkVersion

  const androidVersionCode = buildNumber(app.android?.versionCode)

  return {
    name: app.name ?? pkg.name ?? app.slug ?? basename(projectRoot),
    root: projectRoot,
    displayPath: displayPath(projectRoot, app.slug, resolve(home)),
    bundleId: app.ios?.bundleIdentifier ?? app.android?.package ?? "",
    ...(app.ios?.bundleIdentifier && { iosBundleId: app.ios.bundleIdentifier }),
    ...(app.android?.package && { androidPackage: app.android.package }),
    sdk: sdk ?? "",
    version: app.version ?? pkg.version ?? "0.0.0",
    buildNumber: buildNumber(app.ios?.buildNumber) ?? androidVersionCode ?? 1,
    androidVersionCode: androidVersionCode ?? 1,
  }
}

export function expoExecutable(root: string): string {
  return join(root, "node_modules", ".bin", process.platform === "win32" ? "expo.cmd" : "expo")
}

export async function readExpoConfig(root: string, env?: Record<string, string | undefined>): Promise<unknown> {
  // Only the project's own Expo CLI: without node_modules, `npx expo` would download it first and
  // the deck would sit blank. readProject falls back to app.json in that case.
  const local = expoExecutable(root)
  if (!existsSync(local)) throw new Error("The project's Expo CLI isn't installed (no node_modules/.bin/expo)")
  const child = Bun.spawn([local, "config", "--json", "--type", "public"], {
    cwd: root,
    env,
    stdout: "pipe",
    stderr: "ignore",
    stdin: "ignore",
    timeout: 20_000,
    killSignal: "SIGKILL",
  })
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  if (code !== 0) throw new Error(`Expo config exited with status ${code}`)
  return JSON.parse(stdout)
}

/** Read the detected framework, using a static app.json when Expo config cannot run. */
export async function readProject(
  root: string,
  readAppConfig: (root: string) => unknown | Promise<unknown> = readExpoConfig,
): Promise<Project> {
  const framework = detectFramework(root) ?? "expo"
  if (framework !== "expo") return readFrameworkProject(root, framework, homedir())
  const pkgJson: unknown = await Bun.file(join(root, "package.json")).json()
  try {
    return { ...projectFromConfig(root, await readAppConfig(root), pkgJson, homedir()), framework }
  } catch (cause) {
    const path = join(root, "app.json")
    if (!existsSync(path)) throw new Error(`Could not read Expo configuration in ${root}`, { cause })
    return { ...projectFromConfig(root, await Bun.file(path).json(), pkgJson, homedir()), framework }
  }
}
