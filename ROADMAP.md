# Roadmap

ShipDeck is pre-release. This page lists what each version includes and what is done, so you can
see where the project stands and where help is most useful. Ticked items are merged on `main`.
Unticked items aren't done yet, even where some code exists.

The design for every screen is on the Doop canvas
([`IMu6-qZkbe`](https://doop.design/c/IMu6-qZkbe)) and in [`.github/assets/screens`](.github/assets/screens).

## v0.1.0: first release

The goal: one person can build, sign, submit and ship OTA updates for an **Expo** app with no Expo
account, using their own Mac or Linux machines. v0.1.0 supports Expo projects only; other frameworks
come in v0.2.0.

### Terminal UI

- [x] Wordmark, sidebar, panes and key hints, matching the design (Doop components)
- [x] Compact layout for terminals under 100 columns (frame 15)
- [x] Builds list (01), live build log (02), New build picker (03)
- [x] Failed build with error triage (12)
- [x] Runners and toolchain checks (08)
- [x] Credentials (06), Devices (07), Config (09), Env & secrets (13)
- [x] Release notes from git (16)
- [x] Submit (04) and Updates with channels, rollout and adoption (05)
- [x] Publish blocked by the native-change guard (14)
- [x] Keys overlay (10)
- [x] Agents (19) and agent session with build provenance (20)
- [x] First run with `eas.json` import (11), problem and empty states (18)
- [x] Open a real Expo project (`shipdeck` in the project folder; `--demo` for the demo)

### Builds

- [x] Project detection: `app.json` / `app.config.*`, Expo SDK, version and build number
- [x] `shipdeck.json` with profiles and inheritance, and an `eas.json` importer
- [x] Build history and logs in a local SQLite store
- [x] Failure triage rules for common Android and iOS errors
- [x] Local builds: `expo prebuild`, then `xcodebuild` archive/export or Gradle bundle/assemble
- [x] ssh runners: sync the project with rsync, build remotely, stream the log back
- [x] Build caches (Gradle, CocoaPods, derived data) with hit/miss reporting
- [x] Android release builds: Java and Android SDK preflight, signed `.aab`/`.apk` with the vault keystore, versionCode bump; tested end to end with a fake Gradle toolchain
- [x] Auto-increment build numbers

### Credentials and env

- [x] Encrypted vault (age) in `~/.shipdeck/vault`
- [x] Vault key stored in the OS keychain (macOS Keychain, Linux Secret Service), as the design states
- [x] Generate and renew certificates and profiles through the App Store Connect API
- [x] Import an Android upload keystore
- [x] Register iOS devices for ad-hoc builds
- [x] Per-profile env variables, with secrets in the vault and `env pull`

### Submit

- [x] Release notes from conventional commits, counted against store limits
- [x] Upload to App Store Connect / TestFlight
- [x] Upload to Google Play (Android Publisher API, tracks), configured in `shipdeck.json` (`submit.android`); tested against a fake API until a real account is available

### Over-the-air updates

- [x] Publish an `expo export` to a folder or S3-compatible storage
- [x] `shipdeck serve`: the expo-updates v1 protocol with code signing
- [x] Channels, per-device rollouts, adoption counts, and rollback that republishes
- [x] Native-change guard: block a publish when the fingerprint differs from the build's
- [x] `shipdeck update` and `shipdeck serve` commands wired into the CLI

### Agents and automation

- [x] `shipdeck mcp`: an MCP server for coding agents, with scoped tokens
- [x] Permissions (always, ask, never) and an approval queue in the TUI
- [x] Slack / Discord webhooks for build and update events
- [x] `shipdeck ci init`: write a GitHub Actions workflow that runs ShipDeck on your runners
- [x] Headless commands for every action, with `--json` output

### Project

- [x] Single-binary builds for macOS, Linux (glibc and musl) and Windows, published as `shipdeck-cli`
- [x] CI on Linux, macOS and Windows; a release workflow that only runs on a version tag
- [x] AGENTS.md for coding agents
- [x] README with screenshots, CONTRIBUTING, SECURITY and CODE_OF_CONDUCT
- [x] Tested end to end on a real Expo app: iOS simulator build installed and launched, OTA update served to `curl`
- [x] Verified with a real Apple account: API key, certificate and App Store profile generation, signed `.ipa` export
- [x] Verified with a real Apple account: `shipdeck submit --to app-store` uploaded a build that Apple processed and listed in TestFlight

## v0.2.0: more frameworks

The goal: ship apps that aren't Expo with the same deck. ShipDeck detects the framework from the
project's files and builds with the toolchain that's already on the machine. It never installs a
toolchain: when one is missing, it says where to get it.

### Frameworks

- [x] Framework detection: Expo, Expo Exact (`app.json` + `app.contract`), Flutter (`pubspec.yaml`),
      Swift (`.xcodeproj` / `.xcworkspace`) and Kotlin (`settings.gradle` + `app/`), with a
      `framework` override in `shipdeck.json`
- [x] **[Expo Exact](https://github.com/expo/exact)** (early preview): `exact build` per profile, artifacts from `.exact/build`
- [x] **Flutter:** `flutter build ipa` / `flutter build appbundle`
- [x] **Swift (native iOS):** `xcodebuild` archive and export with the same certificates and profiles
- [x] **Kotlin (native Android):** the project's `./gradlew`, with the same keystore and Play upload
- [x] Toolchain preflight: a missing `exact`, `flutter`, Xcode, JDK or Android SDK stops the build before it starts, with the install link
- [x] Exact, Flutter and Kotlin builds tested end to end with fake toolchains; a Swift app built with ShipDeck and launched on the iOS simulator

### Submit

- [x] App Store uploads through the App Store Connect build upload API, like
      [asc](https://github.com/rorkai/App-Store-Connect-CLI): no Xcode or Transporter needed, so uploads work from Linux too
- [x] `shipdeck submit --ipa <file>` / `--aab <file>`: upload a binary built anywhere, with the same approval rules
- [x] Xcode SDK check: warn when Xcode is older than Apple's minimum (Xcode 26 now, Xcode 27 from April 2027, ITMS-90725)

### Terminal UI

- [x] Framework badges with identity colours (frame 28)
- [x] Builds for an Exact project (24), New build for a Swift project (25)
- [x] Runners: what each runner can build and the toolchain per framework (26)
- [x] First run with framework detection (27)
- [x] Problem states: toolchain missing, updates are Expo only, Xcode too old (28)

OTA updates use the expo-updates protocol, so they stay Expo-only; the other frameworks ship through the stores.

## v0.3.0

Everything that didn't fit in v0.2.0.

### Verification

- [ ] Verified with a real Google Play account: upload to the internal track, then a staged rollout
- [ ] Verified on a real Android toolchain (JDK 17 + Android SDK): signed `.aab` built locally
- [ ] Verified on a real ssh runner
- [ ] Verified with the real `exact` and `flutter` CLIs

### Features

- **[NitroUI](https://nitro-ui.com/):** Margelo's React + TypeScript framework for native iOS and
  Android apps, which uses its own renderer and Nitro Modules instead of React Native's.
- **Remote ShipDeck:** run ShipDeck on another machine, such as a VPS or a Mac mini, and drive it
  from the TUI on your own computer: builds, logs, submits and updates run there, while the keys,
  approvals and screens stay on your side. The connection goes over ssh with no ShipDeck server, and
  store submissions and production publishes still wait for your approval.
- **Exact OTA:** Expo Exact ships its own update mechanism; serve it from your storage like Expo updates.
- **Store listing metadata:** screenshots, descriptions and keywords for both stores, kept in the repo.
- **Team vault:** share credentials with teammates, encrypted to each person's key.
- **Monorepos:** switch between several apps in one repository.
- **More triage rules:** a community-maintained list of known build failures and their fixes.

## Have an idea?

Open a [feature request](https://github.com/Khalidabdi1/ShipDeck/issues/new). New screens start as a
design on the Doop canvas before any code is written.
