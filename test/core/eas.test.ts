import { expect, test } from "bun:test"
import { resolveProfile, ShipdeckConfigSchema } from "../../src/core/config"
import { easToShipdeck } from "../../src/core/eas"

test("converts build profiles and production submission settings and reports unsupported settings", () => {
  const { config, notes } = easToShipdeck({
    cli: { version: ">= 15.0.0" },
    build: {
      base: { node: "22.18.0", env: { EXPO_PUBLIC_API: "https://example.com" } },
      development: {
        extends: "base",
        developmentClient: true,
        channel: "dev",
        ios: { simulator: true, image: "latest" },
        android: { buildType: "apk" },
      },
      production: {
        extends: "base",
        distribution: "store",
        channel: "production",
        autoIncrement: true,
        android: { buildType: "app-bundle" },
      },
      preview: { distribution: "internal", autoIncrement: "version" },
    },
    submit: {
      preview: { android: { track: "internal" } },
      production: {
        ios: { ascApiKeyId: "KEY123", ascApiKeyIssuerId: "issuer", ascAppId: "123456", appleTeamId: "TEAM" },
        android: { serviceAccountKeyPath: "./keys/play.json", track: "production" },
      },
    },
  })
  expect(ShipdeckConfigSchema.parse(config)).toEqual(config)
  expect(config).toEqual({
    profiles: {
      base: { node: "22.18.0", env: { EXPO_PUBLIC_API: "https://example.com" } },
      development: {
        extends: "base",
        distribution: "internal",
        devClient: true,
        channel: "dev",
        ios: { simulator: true },
        android: { buildType: "apk" },
      },
      production: {
        extends: "base",
        distribution: "store",
        channel: "production",
        autoIncrement: true,
        android: { buildType: "aab" },
      },
      preview: { distribution: "internal" },
    },
    runners: [],
    submit: {
      ios: { ascApiKeyId: "KEY123", ascIssuerId: "issuer", ascAppId: "123456", appleTeamId: "TEAM" },
      android: { serviceAccountKey: "./keys/play.json", track: "production" },
    },
  })
  expect(resolveProfile(config, "production").node).toBe("22.18.0")
  expect(notes).toEqual([
    "eas.json.cli: unsupported setting",
    "build.development.ios.image: unsupported setting",
    "build.preview.autoIncrement: unsupported value",
    "submit.preview: unsupported setting",
  ])
})

test("reports incomplete submission credentials and preserves valid build values", () => {
  const { config, notes } = easToShipdeck({
    build: { test: { env: { BAD: 1 }, channel: "test" } },
    submit: { production: { android: { track: "production" }, ios: { ascAppId: "123" } } },
  })
  expect(config).toEqual({ profiles: { test: { channel: "test" } }, runners: [] })
  expect(notes).toHaveLength(3)
})
