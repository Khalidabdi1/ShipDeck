# ShipDeck configuration

Put `shipdeck.json` in your project root. ShipDeck supports Expo, Expo Exact, Flutter, Swift and
Kotlin projects (see [Framework](#framework)). The settings below
build a store-signed iOS archive and Android App Bundle on a Mac, and configure submissions to
TestFlight and the Google Play internal track. Replace the example App Store Connect identifiers,
update URL, and webhook reference with your own.

```json
{
  "profiles": {
    "base": {
      "runner": "local",
      "env": { "EXPO_PUBLIC_API_URL": "https://api.example.com" }
    },
    "production": {
      "extends": "base",
      "distribution": "store",
      "channel": "production",
      "autoIncrement": true,
      "ios": {
        "configuration": "Release",
        "exportMethod": "app-store-connect"
      },
      "android": {
        "buildType": "aab",
        "gradleTask": ":app:bundleRelease"
      }
    }
  },
  "runners": [],
  "updates": {
    "storage": "folder:./.shipdeck/update-files",
    "url": "https://updates.example.com"
  },
  "submit": {
    "ios": {
      "ascApiKeyId": "ABC123DEFG",
      "ascIssuerId": "11111111-2222-3333-4444-555555555555",
      "ascAppId": "1234567890",
      "appleTeamId": "TEAM123ABC"
    },
    "android": {
      "serviceAccountKey": "service-account",
      "track": "internal"
    }
  },
  "notify": [
    {
      "url": "vault:release-webhook",
      "kind": "json",
      "events": ["build.ok", "build.failed", "update.published"]
    }
  ],
  "cache": { "enabled": true }
}
```

Set `expo.ios.bundleIdentifier` and `expo.android.package` in your Expo config. Set up the store API
keys and Android upload keystore in the vault, then generate the matching iOS signing credentials.
Google Play requires the first AAB upload for an app to be done by hand in Play Console. [Store API key and signing setup](API_KEYS.md)

```sh
shipdeck credentials ios generate --bundle-id com.example.app
shipdeck build -p all --profile production
shipdeck submit --build latest --to app-store
shipdeck submit --build latest --to play
```

## Framework

ShipDeck detects the framework from the project's files, in this order:

| Framework | Detected from |
| --- | --- |
| `exact` | `app.json` and `app.contract` |
| `expo` | `expo` in package.json and an `app.json` or `app.config.*` |
| `flutter` | `pubspec.yaml` that depends on the Flutter SDK |
| `kotlin` | `settings.gradle(.kts)` and `app/build.gradle(.kts)`, without React Native or Expo |
| `swift` | an `.xcworkspace` or `.xcodeproj`, and no package.json |

Set `framework` to override detection, for example when a folder matches more than one:

```json
{
  "framework": "swift",
  "profiles": {
    "development": { "distribution": "simulator" },
    "production": { "distribution": "store", "ios": { "scheme": "Pocketlog" } }
  },
  "runners": []
}
```

Each framework builds with its own tool, which must already be installed on the runner:
`exact` for Expo Exact, `flutter` for Flutter, `xcodebuild` for Swift, and the project's
`./gradlew` (or `gradle`) for Kotlin. ShipDeck never installs a toolchain; a missing one stops the
build before it starts, with a link to get it. OTA updates (`channel`, `updates`) are Expo only.

## Profiles

| Key | Behavior |
| --- | --- |
| `extends` | Inherits another named profile. Child settings override parent settings, and `env`, `ios`, and `android` merge by key. |
| `distribution` | `internal` by default. Use `store` for store submissions or `simulator` for an iOS simulator build. |
| `runner` | `local` by default, or the ID of an SSH runner. |
| `channel` | Associates the profile with an Expo OTA update channel. |
| `env` | Public build environment variables. Store secrets with `shipdeck env set NAME VALUE --secret --profile PROFILE`. |
| `devClient` | Uses a development client. Install `expo-dev-client` in the app. |
| `autoIncrement` | Builds with one more than the Expo config's native build number. Update the configured number between releases. |
| `ios.scheme` | Xcode scheme. ShipDeck can infer it from the workspace when omitted. |
| `ios.configuration` | `Release` by default, or `Debug` by default for development clients. |
| `ios.exportMethod` | `app-store-connect` for store distribution and `ad-hoc` for internal distribution by default. Also accepts `app-store`, `development`, and `enterprise`. |
| `ios.simulator` | Builds an iOS simulator app. |
| `android.buildType` | `aab` for an Android App Bundle, the default, or `apk`. |
| `android.gradleTask` | Overrides `:app:bundleRelease` for AAB or `:app:assembleRelease` for APK. ShipDeck collects artifacts from the corresponding standard release output directory. |
| `exact.profile` | Expo Exact only: the `exact build --profile` to run. `app-drop` by default. |
| `node`, `jdk`, `xcode` | Optional version hints. Install and select the toolchains on the runner. |

## Runners

`runners` lists SSH runners. The built-in `local` runner needs no entry. An SSH entry can specify
`id`, `host`, `user`, `port`, `os` (`linux` or `macos`), and a dedicated `path` for its build mirrors.

```json
{
  "id": "android-linux",
  "kind": "ssh",
  "host": "build.example.com",
  "user": "builder",
  "port": 22,
  "os": "linux",
  "path": ".shipdeck/runners/android-linux"
}
```

Configure build credentials and secrets on the SSH runner. iOS builds require a Mac with Xcode
and CocoaPods. Android builds require **JDK 17** and the **Android SDK** installed through Android
Studio or the command-line tools, with the platform and build tools required by the Expo project.
Set `JAVA_HOME` or put Java on `PATH`. Set `ANDROID_HOME` to the SDK directory. ShipDeck also checks
`ANDROID_SDK_ROOT` and `~/Library/Android/sdk` on the local runner. Signed local Linux builds use
Bash to launch the Gradle wrapper.

## Updates

`updates.storage` accepts `folder:./path` or `s3://bucket/prefix`. The object form is
`{ "type": "folder", "path": "..." }` or `{ "type": "s3", "bucket": "...", "region": "...", "endpoint": "...", "prefix": "..." }`.
Set `updates.url` to the HTTP(S) base URL the app can reach. Set `updates.codeSigning.keyId` to use a
vault-backed update signing key. Run `shipdeck serve` to get the manifest URL for
`expo.updates.url`. Successful native builds with `@expo/fingerprint` installed establish the
platform baselines used by update publishing.

## Store submissions

- `submit.ios.ascApiKeyId` and `ascIssuerId` identify the App Store Connect key imported with
  `shipdeck credentials asc-key`. `ascAppId` optionally identifies the App Store Connect app for
  TestFlight notes, and `appleTeamId` selects the Apple developer team for signing setup.
- `submit.android.serviceAccountKey` can be set to `service-account`, the vault entry populated by
  `shipdeck credentials play-key`. ShipDeck v0.1.0 uses that vault entry for uploads.
  `submit.android.track` defaults to `internal` when the Android submission settings are omitted.
  Supported tracks are `internal`, `alpha`, `beta`, and `production`. Override the configured track
  for a single submission with `--track`.

## Notifications

`notify` accepts an array of webhook targets. Each target has a `url`, an optional `kind` of
`json`, `slack`, or `discord`, and an optional `events` allowlist with the event names in the example
above. Put private webhook URLs in the vault under the `notify` scope and use `vault:<name>` in
the config. Legacy `notify: { "webhook": "...", "events": [...] }` settings also work, using
`build.finished` for successful builds. The schema also accepts `submit.done` and its legacy name
`submit.finished`. v0.1.0 emits build and update webhook events.

## Build caches

Local build caching is enabled by default. Set `"cache": { "enabled": false }` to turn it off.
Gradle uses a persistent user home, CocoaPods can reuse its last installed sandbox when the
lockfiles match, and Xcode reuses derived data by project, scheme, configuration, and SDK.
ShipDeck can restore the Pods sandbox when `Podfile.lock` is still available. A regenerated
Xcode project may need `pod install` to rebuild its CocoaPods integration.

Use `shipdeck cache [--json]` to inspect `~/.shipdeck/cache`, or set `SHIPDECK_CACHE_DIR` to use a
different directory. `shipdeck cache clear` clears all three cache kinds. Use
`shipdeck cache clear --kind gradle|pods|derived` to clear one kind. SSH runners manage their own
caches. JavaScript and Metro have no ShipDeck cache in v0.1.0.
