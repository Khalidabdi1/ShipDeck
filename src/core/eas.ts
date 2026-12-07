import { join } from "node:path"
import { z } from "zod"
import { type ShipdeckConfig, ShipdeckConfigSchema } from "./config"

const profileSchema = ShipdeckConfigSchema.shape.profiles.valueType
const submitSchema = ShipdeckConfigSchema.shape.submit.unwrap()
const androidTrack = submitSchema.shape.android.unwrap().shape.track

/** Read the JSON document at the project root for conversion. */
export async function readEasJson(root: string): Promise<unknown> {
  return Bun.file(join(root, "eas.json")).json()
}

/** Convert supported EAS settings and report unsupported fields and values by path. */
export function easToShipdeck(eas: unknown): { config: ShipdeckConfig; notes: string[] } {
  const notes: string[] = []
  const config: ShipdeckConfig = { profiles: {}, runners: [] }

  function object(value: unknown, path: string): Record<string, unknown> | undefined {
    if (value === undefined) return undefined
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
    notes.push(`${path}: expected an object`)
  }

  function fields<S extends z.ZodRawShape>(
    data: Record<string, unknown>,
    path: string,
    shape: S,
    nested: string[] = [],
  ): z.output<z.ZodObject<S>> {
    const entries = Object.entries(data).flatMap(([key, value]) => {
      const schema = Object.hasOwn(shape, key) ? shape[key] : undefined
      if (schema) {
        const parsed = z.safeParse(schema, value)
        if (parsed.success) return [[key, parsed.data]]
        notes.push(`${path}.${key}: unsupported value`)
      } else if (!nested.includes(key)) {
        notes.push(`${path}.${key}: unsupported setting`)
      }
      return []
    })
    return Object.fromEntries(entries)
  }

  const root = object(eas, "eas.json")
  if (!root) return { config, notes }
  fields(root, "eas.json", {}, ["build", "submit"])

  const builds = object(root.build, "build")
  config.profiles = Object.fromEntries(
    Object.entries(builds ?? {}).flatMap(([name, value]) => {
      const path = `build.${name}`
      const build = object(value, path)
      if (!build) return []
      const { developmentClient, ...profile } = fields(
        build,
        path,
        {
          developmentClient: z.boolean().optional(),
          distribution: z.enum(["store", "internal"]).optional(),
          channel: profileSchema.shape.channel,
          env: profileSchema.shape.env,
          extends: profileSchema.shape.extends,
          autoIncrement: profileSchema.shape.autoIncrement,
          node: profileSchema.shape.node,
        },
        ["ios", "android"],
      )
      if (developmentClient) {
        if (profile.distribution === "store") {
          notes.push(`${path}.distribution: converted to internal for developmentClient`)
        }
        profile.distribution = "internal"
      }
      const devClient = developmentClient ? { devClient: true } : {}

      const ios = object(build.ios, `${path}.ios`)
      const android = object(build.android, `${path}.android`)
      const iosOptions = ios && fields(ios, `${path}.ios`, { simulator: z.boolean().optional() })
      const androidOptions =
        android &&
        fields(android, `${path}.android`, {
          buildType: z
            .enum(["app-bundle", "apk"])
            .transform((type) => (type === "app-bundle" ? "aab" : "apk"))
            .optional(),
        })
      return [
        [
          name,
          {
            ...profile,
            ...devClient,
            ...(iosOptions?.simulator !== undefined && { ios: iosOptions }),
            ...(androidOptions?.buildType !== undefined && { android: { buildType: androidOptions.buildType } }),
          },
        ],
      ]
    }),
  )

  const submit = object(root.submit, "submit")
  if (submit) fields(submit, "submit", {}, ["production"])
  const production = object(submit?.production, "submit.production")
  if (production) {
    fields(production, "submit.production", {}, ["ios", "android"])
    const ios = object(production.ios, "submit.production.ios")
    const android = object(production.android, "submit.production.android")
    const options: NonNullable<ShipdeckConfig["submit"]> = {}
    if (ios) {
      const { ascApiKeyIssuerId, ...settings } = fields(ios, "submit.production.ios", {
        ascApiKeyId: z.string().optional(),
        ascApiKeyIssuerId: z.string().optional(),
        ascAppId: z.string().optional(),
        appleTeamId: z.string().optional(),
      })
      const { ascApiKeyId } = settings
      if (ascApiKeyId !== undefined && ascApiKeyIssuerId !== undefined) {
        options.ios = { ...settings, ascApiKeyId, ascIssuerId: ascApiKeyIssuerId }
      } else {
        notes.push("submit.production.ios: requires ascApiKeyId and ascApiKeyIssuerId")
      }
    }
    if (android) {
      const { serviceAccountKeyPath, track } = fields(android, "submit.production.android", {
        serviceAccountKeyPath: z.string().optional(),
        track: androidTrack.optional(),
      })
      if (serviceAccountKeyPath !== undefined && track !== undefined) {
        options.android = { serviceAccountKey: serviceAccountKeyPath, track }
      } else {
        notes.push("submit.production.android: requires serviceAccountKeyPath and a supported track")
      }
    }
    if (options.ios || options.android) config.submit = options
  }

  return { config, notes }
}
