import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { z } from "zod"
import { FrameworkSchema } from "./frameworks/detect"
import type { Framework } from "./model"
import { sshRunnerSchema } from "./runners/ssh"

const profileSchema = z.object({
  extends: z.string().optional(),
  distribution: z.enum(["store", "internal", "simulator"]).optional(),
  /** Build a development client (expo-dev-client) instead of the release app. */
  devClient: z.boolean().optional(),
  channel: z.string().optional(),
  runner: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
  ios: z
    .object({
      scheme: z.string().optional(),
      configuration: z.enum(["Release", "Debug"]).optional(),
      exportMethod: z.enum(["app-store-connect", "app-store", "ad-hoc", "development", "enterprise"]).optional(),
      simulator: z.boolean().optional(),
    })
    .optional(),
  exact: z.object({ profile: z.string().optional() }).optional(),
  android: z
    .object({
      buildType: z.enum(["aab", "apk"]),
      gradleTask: z.string().optional(),
    })
    .optional(),
  autoIncrement: z.boolean().optional(),
  node: z.string().optional(),
  jdk: z.string().optional(),
  xcode: z.string().optional(),
})

/** Validate the settings stored in a project's shipdeck.json. */
export const ShipdeckConfigSchema = z.object({
  $schema: z.string().optional(),
  framework: FrameworkSchema.optional(),
  profiles: z.record(z.string(), profileSchema),
  runners: z.array(sshRunnerSchema),
  updates: z
    .object({
      storage: z.union([
        z.string().regex(/^(?:folder:.+|s3:\/\/[a-z0-9][a-z0-9.-]*(?:\/[^?#\\]*)?)$/),
        z.discriminatedUnion("type", [
          z.object({ type: z.literal("folder"), path: z.string() }),
          z.object({
            type: z.literal("s3"),
            bucket: z.string(),
            region: z.string().optional(),
            endpoint: z.string().optional(),
            prefix: z.string().optional(),
          }),
        ]),
      ]),
      url: z.url({ protocol: /^https?$/ }).refine((value) => {
        const url = new URL(value)
        return !url.username && !url.password && !url.search && !url.hash
      }, "Use a public HTTP(S) URL without credentials, query, or fragment"),
      codeSigning: z.object({ keyId: z.string() }).optional(),
    })
    .optional(),
  submit: z
    .object({
      ios: z
        .object({
          ascApiKeyId: z.string(),
          ascIssuerId: z.string(),
          ascAppId: z.string().optional(),
          appleTeamId: z.string().optional(),
        })
        .optional(),
      android: z
        .object({
          serviceAccountKey: z.string(),
          track: z.enum(["internal", "alpha", "beta", "production"]),
        })
        .optional(),
    })
    .optional(),
  notify: z
    .object({
      webhook: z.string().optional(),
      events: z.array(z.enum(["build.finished", "build.failed", "update.published", "submit.finished"])).optional(),
    })
    .optional()
    .or(
      z.array(
        z.object({
          url: z.string(),
          kind: z.enum(["slack", "discord", "json"]).optional(),
          events: z.array(z.enum(["build.ok", "build.failed", "update.published", "submit.done"])).optional(),
        }),
      ),
    ),
  agents: z
    .object({
      defaults: z
        .record(
          z.enum(["read", "build", "publishPreview", "submit", "publishProduction", "credentials"]),
          z.enum(["always", "ask", "never"]),
        )
        .optional(),
    })
    .optional(),
  cache: z.object({ enabled: z.boolean() }).optional(),
})

/** The validated project configuration, before resolving profile inheritance. */
export type ShipdeckConfig = z.infer<typeof ShipdeckConfigSchema>

/** Read and validate shipdeck.json in the given project root. */
export async function readConfig(root: string): Promise<ShipdeckConfig> {
  return ShipdeckConfigSchema.parse(await Bun.file(join(root, "shipdeck.json")).json())
}

/** Validate and write shipdeck.json with two-space indentation and a final newline. */
export async function writeConfig(root: string, cfg: ShipdeckConfig, { exclusive = false } = {}): Promise<void> {
  const config = ShipdeckConfigSchema.parse(cfg)
  await writeFile(join(root, "shipdeck.json"), `${JSON.stringify(config, null, 2)}\n`, { flag: exclusive ? "wx" : "w" })
}

/** Return starter profiles for development, preview, and production. */
export function defaultConfig(): ShipdeckConfig {
  return {
    profiles: {
      development: { distribution: "internal" },
      preview: { distribution: "internal", channel: "preview" },
      production: { distribution: "store", channel: "production" },
    },
    runners: [],
  }
}

/**
 * The profiles first-run setup writes for a project that isn't Expo (Doop frame 27). Exact's own
 * CLI profile is "app-drop"; native projects get a simulator/ad-hoc/store trio.
 */
export function starterConfig(framework: Exclude<Framework, "expo">): ShipdeckConfig {
  const profiles: ShipdeckConfig["profiles"] =
    framework === "exact"
      ? {
          "app-drop": { distribution: "internal", exact: { profile: "app-drop" } },
          production: { distribution: "store", exact: { profile: "production" } },
        }
      : {
          development: { distribution: "simulator" },
          preview: { distribution: "internal" },
          production: { distribution: "store" },
        }
  return { framework, profiles, runners: [] }
}

type Profile = ShipdeckConfig["profiles"][string]
type ResolvedProfile = Omit<Profile, "extends" | "distribution" | "runner"> & {
  distribution: NonNullable<Profile["distribution"]>
  runner: string
}

/** Resolve the inheritance chain, merging profile options and applying defaults once. */
export function resolveProfile(cfg: ShipdeckConfig, name: string): ResolvedProfile {
  const chain = new Set<string>()

  function resolve(current: string): ResolvedProfile {
    if (chain.has(current)) {
      throw new Error(`Profile inheritance cycle: ${[...chain, current].join(" -> ")}`)
    }
    const profile = cfg.profiles[current]
    if (!profile || !Object.hasOwn(cfg.profiles, current)) {
      throw new Error(`Unknown profile "${current}"${chain.size ? ` (extended by ${[...chain].join(" -> ")})` : ""}`)
    }

    chain.add(current)
    const { extends: parentName, env, ios, android, exact, distribution, runner, ...options } = profile
    const parent = parentName === undefined ? undefined : resolve(parentName)

    return {
      ...parent,
      ...options,
      distribution: distribution ?? parent?.distribution ?? "internal",
      runner: runner ?? parent?.runner ?? "local",
      ...(env && { env: { ...parent?.env, ...env } }),
      ...(ios && { ios: { ...parent?.ios, ...ios } }),
      ...(android && { android: { ...parent?.android, ...android } }),
      ...(exact && { exact: { ...parent?.exact, ...exact } }),
    }
  }

  return resolve(name)
}
