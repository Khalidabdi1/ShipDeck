import { basename, dirname, join, resolve } from "node:path"
import { z } from "zod"
import type { Framework, Project } from "../model"
import { gradleFile, readText, xcodeContainers } from "./detect"
import { buildNumber, displayPath } from "./metadata"

type Metadata = Pick<
  Project,
  | "name"
  | "iosBundleId"
  | "androidPackage"
  | "androidVersionCode"
  | "sdk"
  | "version"
  | "buildNumber"
  | "xcodeContainer"
  | "scheme"
>

const text = z.string().min(1).optional().catch(undefined)
const exactConfig = z.object({
  name: text,
  id: text,
  version: text,
  build: z.union([z.string(), z.number()]).optional().catch(undefined),
})

async function readExact(root: string): Promise<Metadata> {
  const { name, id, version, build } = exactConfig.parse(await Bun.file(join(root, "app.json")).json())
  const number = buildNumber(build) ?? 1
  return {
    name: name ?? basename(root),
    sdk: "exact",
    version: version ?? "0.0.0",
    buildNumber: number,
    androidVersionCode: number,
    ...(id && { iosBundleId: id, androidPackage: id }),
  }
}

function yamlValue(raw: string | undefined): string | undefined {
  return (
    raw
      ?.replace(/[ \t]+#.*$/, "")
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2") || undefined
  )
}

function gradleMetadata(root: string) {
  const path = gradleFile(join(root, "app"), "build.gradle")
  const gradle = path ? readText(path).replace(/\/\*[\s\S]*?\*\/|^[ \t]*\/\/[^\r\n]*/gm, "") : ""
  const androidPackage = gradle.match(/\bapplicationId[ \t]*(?:[=(][ \t]*)?(['"])([^'"\r\n]+)\1/)?.[2]
  const version = gradle.match(/\bversionName[ \t]*(?:[=(][ \t]*)?(['"])([^'"\r\n]+)\1/)?.[2]
  const number = buildNumber(gradle.match(/\bversionCode[ \t]*(?:[=(][ \t]*)?(\d+)\b/)?.[1])
  return { androidPackage, version, number }
}

function assignment(settings: string, key: string): string | undefined {
  return settings
    .match(new RegExp(`\\b${key}[ \\t]*=[ \\t]*(?:"([^"\\r\\n]+)"|([^;\\r\\n]+));`))
    ?.slice(1)
    .find(Boolean)
    ?.trim()
}

/** Follow the first application target's configuration list when the pbxproj has one. */
function appBuildSettings(pbx: string): string {
  const configurations = new Map<string, string>()
  const lists = new Map<string, string[]>()
  for (const [, id = "", body = ""] of pbx.matchAll(
    /^[ \t]*([a-f\d]{24})(?: \/\*[^\r\n]*?\*\/)? = \{([\s\S]*?)^[ \t]*\};[ \t]*$/gim,
  )) {
    if (/\bisa = XCBuildConfiguration;/.test(body)) {
      // The object's first closing brace can be the nested buildSettings delimiter.
      configurations.set(id, body)
    }
    if (/\bisa = XCConfigurationList;/.test(body)) {
      lists.set(id, body.match(/\bbuildConfigurations = \(([\s\S]*?)\);/)?.[1]?.match(/\b[a-f\d]{24}\b/gi) ?? [])
    }
  }
  const target = pbx.match(
    /\/\* Begin PBXNativeTarget section \*\/([\s\S]*?)\/\* End PBXNativeTarget section \*\//,
  )?.[1]
  const app = target
    ?.split(/\r?\n[ \t]*\};/)
    .find((body) => /\bproductType = "?com\.apple\.product-type\.application"?;/.test(body))
  const list = app?.match(/\bbuildConfigurationList = ([a-f\d]{24})\b/i)?.[1]
  if (list) {
    const settings = lists
      .get(list)
      ?.map((id) => configurations.get(id))
      .filter((value) => value !== undefined)
    if (settings?.length)
      return settings.find((value) => assignment(value, "PRODUCT_BUNDLE_IDENTIFIER")) ?? settings[0] ?? ""
  }

  const isAppId = (id: string | undefined) => id && !(/[.-]tests?$/i.test(id) || /Tests?$/.test(id))
  const blocks = [...pbx.matchAll(/\bbuildSettings\s*=\s*\{([\s\S]*?)\};/g)]
  const matching = blocks.find(([, body = ""]) => isAppId(assignment(body, "PRODUCT_BUNDLE_IDENTIFIER")))
  if (matching?.[1]) return matching[1]
  if (blocks.length) return ""
  // Minimal project files may contain only assignments.
  return pbx.replace(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*[^;]+;/g, (line) =>
    isAppId(assignment(line, "PRODUCT_BUNDLE_IDENTIFIER")) ? line : "",
  )
}

function xcodeMetadata(project: string | undefined) {
  const settings = project ? appBuildSettings(readText(join(project, "project.pbxproj"))) : ""
  return {
    iosBundleId: assignment(settings, "PRODUCT_BUNDLE_IDENTIFIER"),
    version: assignment(settings, "MARKETING_VERSION"),
    number: buildNumber(assignment(settings, "CURRENT_PROJECT_VERSION")),
  }
}

function readFlutter(root: string): Metadata {
  const yaml = readText(join(root, "pubspec.yaml"))
  const name = yamlValue(yaml.match(/^name:[ \t]*(.*)$/m)?.[1])
  const [version, build] = yamlValue(yaml.match(/^version:[ \t]*(.*)$/m)?.[1])?.split("+") ?? []
  const number = buildNumber(build) ?? 1
  const { iosBundleId } = xcodeMetadata(join(root, "ios", "Runner.xcodeproj"))
  const { androidPackage } = gradleMetadata(join(root, "android"))
  return {
    name: name ?? basename(root),
    version: version ?? "0.0.0",
    buildNumber: number,
    androidVersionCode: number,
    sdk: "",
    ...(iosBundleId && { iosBundleId }),
    ...(androidPackage && { androidPackage }),
  }
}

function readSwift(root: string): Metadata {
  const workspace = xcodeContainers(root, "xcworkspace")[0]
  const projects = xcodeContainers(root, "xcodeproj")
  const name = basename(workspace ?? projects[0] ?? root).replace(/\.(xcworkspace|xcodeproj)$/, "")
  const reference =
    workspace &&
    readText(join(workspace, "contents.xcworkspacedata")).match(
      /location\s*=\s*"(?:group|container):([^"]+\.xcodeproj)"/,
    )?.[1]
  const project =
    projects.find((path) => basename(path, ".xcodeproj") === name) ??
    (reference && resolve(dirname(workspace ?? root), reference)) ??
    projects[0]
  const { iosBundleId, version, number } = xcodeMetadata(project || projects[0])
  const container = workspace ?? projects[0]
  return {
    name,
    sdk: "",
    version: version ?? "0.0.0",
    buildNumber: number ?? 1,
    scheme: name,
    ...(container && { xcodeContainer: basename(container) }),
    ...(iosBundleId && { iosBundleId }),
  }
}

function readKotlin(root: string): Metadata {
  const settings = gradleFile(root, "settings.gradle")
  const name = settings && readText(settings).match(/^[ \t]*rootProject\.name\s*=\s*(['"])([^'"\r\n]+)\1/m)?.[2]
  const { androidPackage, version, number = 1 } = gradleMetadata(root)
  return {
    name: name ?? basename(root),
    sdk: "",
    version: version ?? "0.0.0",
    buildNumber: number,
    androidVersionCode: number,
    ...(androidPackage && { androidPackage }),
  }
}

const readers = { exact: readExact, flutter: readFlutter, swift: readSwift, kotlin: readKotlin }

export async function readFrameworkProject(
  root: string,
  framework: Exclude<Framework, "expo">,
  home: string,
): Promise<Project> {
  root = resolve(root)
  const metadata = await readers[framework](root)
  return {
    ...metadata,
    root,
    displayPath: displayPath(root, undefined, resolve(home)),
    bundleId: metadata.iosBundleId ?? metadata.androidPackage ?? "",
    framework,
  }
}
