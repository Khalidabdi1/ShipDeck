import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import type { Framework } from "../model"

export const FrameworkSchema = z.enum(["expo", "exact", "flutter", "swift", "kotlin"])

const appFiles = ["app.json", "app.config.js", "app.config.ts", "app.config.mjs"]
const dependencySchema = z.record(z.string(), z.unknown()).optional().catch(undefined)
const packageSchema = z.object({ dependencies: dependencySchema, devDependencies: dependencySchema })
const overrideSchema = z.object({ framework: FrameworkSchema })
const legacyExpoSchema = z.object({ expo: z.record(z.string(), z.unknown()) })

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
}

export function readText(path: string): string {
  return isFile(path) ? readFileSync(path, "utf8") : ""
}

function json(path: string): unknown {
  try {
    return JSON.parse(readText(path))
  } catch {
    return undefined
  }
}

export function projectConfigFile(root: string): string | undefined {
  return appFiles.find((name) => isFile(join(root, name)))
}

export function gradleFile(root: string, name: string): string | undefined {
  return [name, `${name}.kts`].map((file) => join(root, file)).find(isFile)
}

export function xcodeContainers(root: string, extension: "xcworkspace" | "xcodeproj"): string[] {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.name.endsWith(`.${extension}`) && (entry.isDirectory() || entry.isSymbolicLink()))
    .map(({ name }) => join(root, name))
    .sort()
}

/** Existing static Expo projects may have a wrapped app.json before Expo is added to package.json. */
export function legacyExpoProject(root: string): boolean {
  return isFile(join(root, "package.json")) && legacyExpoSchema.safeParse(json(join(root, "app.json"))).success
}

function hasFlutterDependency(pubspec: string): boolean {
  const lines = pubspec.split(/\r?\n/)
  const start = lines.findIndex((line) => /^dependencies:[ \t]*(?:#.*)?$/.test(line))
  if (start < 0) return false
  let dependencyIndent: number | undefined
  let flutter = false
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue
    const indent = line.length - line.trimStart().length
    if (!indent) break
    dependencyIndent ??= indent
    if (indent === dependencyIndent) {
      if (/^flutter:\s*\{\s*sdk:\s*flutter\s*\}/.test(line.trim())) return true
      flutter = /^flutter:\s*(?:#.*)?$/.test(line.trim())
    } else if (flutter && /^sdk:\s*['"]?flutter['"]?(?:\s+#.*)?\s*$/.test(line.trim())) {
      return true
    }
  }
  return false
}

/** Detect a framework from its project markers without running its toolchain. */
export function detectFramework(root: string): Framework | undefined {
  const override = overrideSchema.safeParse(json(join(root, "shipdeck.json")))
  if (override.success) return override.data.framework
  if (isFile(join(root, "app.json")) && isFile(join(root, "app.contract"))) return "exact"

  const packagePath = join(root, "package.json")
  const pkg = packageSchema.safeParse(json(packagePath)).data
  const dependsOn = (name: string) =>
    Object.hasOwn(pkg?.dependencies ?? {}, name) || Object.hasOwn(pkg?.devDependencies ?? {}, name)
  if (dependsOn("expo") && projectConfigFile(root)) return "expo"

  if (hasFlutterDependency(readText(join(root, "pubspec.yaml")))) return "flutter"
  if (
    gradleFile(root, "settings.gradle") &&
    gradleFile(join(root, "app"), "build.gradle") &&
    !dependsOn("react-native") &&
    !dependsOn("expo")
  )
    return "kotlin"
  if (
    !isFile(packagePath) &&
    (xcodeContainers(root, "xcworkspace").length || xcodeContainers(root, "xcodeproj").length)
  )
    return "swift"
}
