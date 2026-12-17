<p align="center">
  <img src=".github/assets/social/banner.gif" alt="A pixel snake eats the ShipDeck logo square by square, then the logo ships back in" width="100%">
</p>

# ShipDeck

**ShipDeck is an open-source terminal UI for shipping mobile apps: Expo, Expo Exact, Flutter,
Swift and Kotlin.** It opens your project, shows local build history and logs, and helps you find
the cause of common build failures. Build, sign, submit to the App Store and Google Play, and ship
over-the-air updates for Expo apps, on machines you control, with no ShipDeck account or hosted service.

[![CI](https://github.com/Khalidabdi1/ShipDeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Khalidabdi1/ShipDeck/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm: shipdeck-cli](https://img.shields.io/badge/npm-shipdeck--cli-CB3837.svg)](https://www.npmjs.com/package/shipdeck-cli)

**ShipDeck v0.2.0 adds Expo Exact, Flutter, Swift and Kotlin**, App Store uploads through Apple's API,
and `shipdeck submit --ipa / --aab` for binaries built anywhere (see the [roadmap](ROADMAP.md)).

## Supported frameworks

ShipDeck detects the framework from the project's files and builds with the toolchain already on
your machine or runner. It never installs a toolchain: if one is missing, the build stops before it
starts and tells you where to get it. Set `"framework"` in `shipdeck.json` to override detection.

| Framework | Detected from | Builds with | Store submit | OTA updates | Status |
| --- | --- | --- | --- | --- | --- |
| Expo | `app.json` / `app.config.*` + `expo` in package.json | `expo prebuild`, then `xcodebuild` / Gradle | App Store, Google Play | Yes | Verified on real apps |
| [Expo Exact](https://github.com/expo/exact) | `app.json` + `app.contract` | `exact build` | App Store, Google Play | Not yet (v0.3.0) | Early preview; tested with a fake `exact` CLI |
| Flutter | `pubspec.yaml` with the Flutter SDK | `flutter build ipa` / `appbundle` | App Store, Google Play | No | Tested with a fake `flutter` CLI |
| Swift (native iOS) | `.xcodeproj` / `.xcworkspace`, no package.json | `xcodebuild` archive and export | App Store | No | Simulator build verified on Xcode 26.2 |
| Kotlin (native Android) | `settings.gradle` + `app/build.gradle`, no React Native | the project's `./gradlew` | Google Play | No | Tested with a fake Gradle |

Got an `.ipa` or `.aab` from somewhere else? `shipdeck submit --ipa <file> --to app-store` or
`shipdeck submit --aab <file> --to play` uploads it with the same approval rules.

## Screens

The UI was designed on Doop first, and every screen matches its frame. The grid shows the
approved designs, including flows you can preview in the demo while their underlying actions are
still in development. [Doop canvas](https://doop.design/c/IMu6-qZkbe)

<table>
  <tr>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/01-builds.png"><img src=".github/assets/screens/01-builds.png" alt="Build history"></a><br>
      Build history
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/02-build-log.png"><img src=".github/assets/screens/02-build-log.png" alt="Live build log"></a><br>
      Live build log
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/03-new-build.png"><img src=".github/assets/screens/03-new-build.png" alt="New build picker"></a><br>
      New build picker
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/12-build-failed.png"><img src=".github/assets/screens/12-build-failed.png" alt="Build failure and likely fix"></a><br>
      Build failure and likely fix
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/04-submit.png"><img src=".github/assets/screens/04-submit.png" alt="Store submissions"></a><br>
      Store submissions
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/05-updates.png"><img src=".github/assets/screens/05-updates.png" alt="Update channels and rollouts"></a><br>
      Update channels and rollouts
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/14-publish-blocked.png"><img src=".github/assets/screens/14-publish-blocked.png" alt="Publish blocked by a native change"></a><br>
      Publish blocked by a native change
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/06-credentials.png"><img src=".github/assets/screens/06-credentials.png" alt="Signing credentials"></a><br>
      Signing credentials
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/13-env.png"><img src=".github/assets/screens/13-env.png" alt="Environment variables and secrets"></a><br>
      Environment variables and secrets
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/07-devices.png"><img src=".github/assets/screens/07-devices.png" alt="Device inventory"></a><br>
      Device inventory
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/08-runners.png"><img src=".github/assets/screens/08-runners.png" alt="Runners and toolchain checks"></a><br>
      Runners and toolchain checks
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/19-agents.png"><img src=".github/assets/screens/19-agents.png" alt="Agents and pending approvals"></a><br>
      Agents and pending approvals
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/24-builds-exact.png"><img src=".github/assets/screens/24-builds-exact.png" alt="Builds for an Expo Exact project"></a><br>
      Builds for an Expo Exact project
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/25-new-build-swift.png"><img src=".github/assets/screens/25-new-build-swift.png" alt="New build for a Swift project"></a><br>
      New build for a Swift project
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/26-runners-frameworks.png"><img src=".github/assets/screens/26-runners-frameworks.png" alt="What each runner can build"></a><br>
      What each runner can build
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/20-agent-session.png"><img src=".github/assets/screens/20-agent-session.png" alt="Agent session and build provenance"></a><br>
      Agent session and build provenance
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/11-first-run.png"><img src=".github/assets/screens/11-first-run.png" alt="First-run setup"></a><br>
      First-run setup
    </td>
    <td width="33%" valign="top">
      <a href=".github/assets/screens/15-compact.png"><img src=".github/assets/screens/15-compact.png" alt="Compact layout under 100 columns"></a><br>
      Compact layout under 100 columns
    </td>
  </tr>
</table>

## Quick start

No Bun or Node version requirements: npm installs a prebuilt binary for your platform.

```sh
npx shipdeck-cli --demo        # try it on the built-in demo project
npm install -g shipdeck-cli    # or install the `shipdeck` command
```

Then run `shipdeck` in your project folder. On first run, ShipDeck shows the framework it detected
and offers to write a starter `shipdeck.json` (for Expo, it can import your existing `eas.json`).

### From source

Use the Bun version in [`.bun-version`](.bun-version):

```sh
git clone https://github.com/Khalidabdi1/ShipDeck.git
cd ShipDeck
bun install
bun run demo          # Expo demo
bun run demo:exact    # Expo Exact demo
bun run demo:swift    # Swift demo
```

## Keys

ShipDeck uses torlink-style navigation.

| Key | What it does |
| --- | --- |
| ← / → or `h` / `l` | Move focus left to the sidebar or right to the content. On a detail page, ← goes back. |
| `tab` | Next pane: the content's lists top to bottom, then back to the sidebar |
| ↑ / ↓ or `k` / `j` | Move up or down and wrap. Moving past the last row of a pane continues into the next pane with selectable rows. |
| `1`–`9` | Jump to a section |
| `enter` | Open the selected item or enter the section from the sidebar |
| `esc` | Go back or close the keys overlay |
| `shift+/` (`?`) | Show all keys |
| `q` | Quit |

In Env, ← / → switch profiles while the content has focus. Use `h` or `tab` to return to the sidebar.

## Commands

| Command | What it does |
| --- | --- |
| `shipdeck` | Open the terminal UI in an Expo, Expo Exact, Flutter, Swift or Kotlin project |
| `shipdeck --demo [expo\|exact\|swift]` | Open a built-in demo: an Expo, Expo Exact or Swift project |
| `shipdeck --version` | Print the version |
| `shipdeck --help` | Show available commands |
| `shipdeck build -p ios\|android\|all --profile <name>` | Run a local native build |
| `shipdeck update --channel <name>` | Publish a fingerprint-guarded Expo update |
| `shipdeck update rollback --channel <name>` | Restore the previous compatible update |
| `shipdeck update rollout --channel <name> <percent>` | Change the rollout percentage |
| `shipdeck serve` | Serve updates from your own storage |
| `shipdeck env` | List, set, remove, or pull profile variables |
| `shipdeck ci init` | Generate a GitHub Actions workflow for your runners |
| `shipdeck status --json` | Read the current deck snapshot with vault values masked |
| `shipdeck credentials` | Store App Store Connect and Google Play keys; generate iOS signing; import a keystore |
| `shipdeck devices` | List and register iOS devices for ad-hoc builds |
| `shipdeck submit --build latest --to app-store\|play` | Upload a build to TestFlight / the App Store or Google Play |
| `shipdeck submit --ipa <file> --to app-store` | Upload an `.ipa` built anywhere, through the App Store Connect API |
| `shipdeck submit --aab <file> --to play` | Upload an `.aab` built anywhere to Google Play |
| `shipdeck mcp` | MCP server for coding agents; store submits and production publishes wait for you |
| `shipdeck agents` | Add, list or revoke agent tokens |
| `shipdeck runners` | List and check ssh build machines |
| `shipdeck cache [--json]` | Inspect local build cache sizes |
| `shipdeck cache clear [--kind <kind>]` | Clear all or one kind of local build cache |

### Store API keys

Signing and store uploads need an App Store Connect API key and a Google Play service account key.
[docs/API_KEYS.md](docs/API_KEYS.md) walks through creating each one and handing it to ShipDeck:

```sh
shipdeck credentials asc-key --key-id ABC123DEFG --issuer-id <issuer-id> --p8 AuthKey_ABC123DEFG.p8
shipdeck credentials play-key --json-key play-service-account.json
```

Simulator builds and OTA updates need no keys. App Store uploads use Apple's build upload API
with the same key, so they need neither Xcode nor Transporter and work from Linux too.

## How it works

- **Projects and builds.** ShipDeck opens a project from your filesystem with no ShipDeck account
  or central server. A local SQLite database stores build history and logs. Native builds run on
  your machine or on ssh runners listed in `shipdeck.json`.
- **Credentials.** The local vault in `~/.shipdeck/vault` encrypts secrets with age and stores the
  key in the OS keychain when available. On a machine without a usable keychain, it can use a key
  supplied through the environment or a local file with restricted permissions.
- **Over-the-air updates.** ShipDeck publishes an Expo export to a folder or S3-compatible storage
  and serves manifests and assets using the `expo-updates` v1 protocol, with optional code signing.
- **Agents.** `shipdeck agents add <name>` prints a scoped token once; the agent connects with
  `shipdeck mcp`. Each action is always, ask or never. Store submissions and production publishes
  always wait for you to press `y` on the Agents screen.

## Configuration

See the [configuration guide](docs/CONFIG.md) for all settings and a complete example for TestFlight
and Google Play. Put `shipdeck.json` at the root of your project. Profiles can inherit settings with
`extends`. Here, `preview` inherits the internal distribution setting from `development`.

```json
{
  "profiles": {
    "development": { "distribution": "internal" },
    "preview": { "extends": "development", "channel": "preview" },
    "production": { "distribution": "store", "channel": "production" }
  },
  "runners": []
}
```

If you already have an `eas.json`, choose **Yes, import** on first run to write the
supported build profiles to `shipdeck.json`.

For OTA updates, add an `updates` object to `shipdeck.json`:

```json
{
  "updates": {
    "storage": "folder:./.shipdeck/update-files",
    "url": "http://127.0.0.1:3000"
  }
}
```

Use a public HTTPS base URL for devices outside your machine. Run `shipdeck serve` to get the
manifest URL for `expo.updates.url`. Configure Expo with an explicit runtime version or the
`appVersion` policy and make a successful ShipDeck build with `@expo/fingerprint` installed
for each platform you plan to update. The default `--platform all` requires both baselines.
Production CLI changes require interactive confirmation.

For S3, use `s3://bucket/prefix` and supply AWS credentials through the process environment or
the vault entry `updates/s3.json`. Keep `.shipdeck/` out of Git. Its project-local database stores
the active channel and rollout state used by both publishing and serving.

## Compared with `eas build --local`

Expo's local build command runs the build on your own machine and uses Expo for authentication
and managed credentials. [Expo local build docs](https://docs.expo.dev/build-reference/local-builds/)

| | `eas build --local` | ShipDeck |
| --- | --- | --- |
| Account | Expo login and an EAS project | No ShipDeck account or server |
| Credentials | Managed credentials from EAS or a local `credentials.json` | Encrypted vault on your machine |
| Where builds run | The machine running the command | This machine, or Mac and Linux machines over ssh |
| Store submit | EAS Submit runs on Expo's servers | Uploads straight to App Store Connect and Google Play from your machine |
| OTA updates | EAS Update is hosted by Expo | `shipdeck serve` serves updates from folder or S3-compatible storage |
| History | Local builds stay off the EAS dashboard | Every build is recorded with its log, triage and who started it |
| Failed builds | Inspect the build log | Triage highlights common iOS and Android errors and suggests a likely fix |
| AI agents | No built-in agent controls in the local build command | Scoped tokens; store submits and production publishes wait for your approval |

[Doop comparison frame](.github/assets/screens/21-vs-eas-local.png)

## Roadmap

See [ROADMAP.md](ROADMAP.md) for what's in each release and what comes in v0.3.0.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and follow the
[Code of Conduct](CODE_OF_CONDUCT.md). To disclose a vulnerability, see the
[security policy](SECURITY.md).

## Sponsor

Support ShipDeck through [GitHub Sponsors](https://github.com/sponsors/Khalidabdi1).

## License

[MIT](LICENSE) © Khalid Abdi
