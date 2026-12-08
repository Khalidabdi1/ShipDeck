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

## v0.2.0

Everything that didn't fit in v0.1.0.

### Verification

- [ ] Verified with a real Google Play account: upload to the internal track, then a staged rollout
- [ ] Verified on a real Android toolchain (JDK 17 + Android SDK): signed `.aab` built locally
- [ ] Verified on a real ssh runner

### Features

- **Xcode SDK check:** warn before an upload when the runner's Xcode is older than Apple's required
  SDK (from April 2027, Apple requires the iOS 27 SDK / Xcode 27).
- **Store listing metadata:** screenshots, descriptions and keywords for both stores, kept in the repo.
- **Team vault:** share credentials with teammates, encrypted to each person's key.
- **Monorepos:** switch between several Expo apps in one repository.
- **More triage rules:** a community-maintained list of known build failures and their fixes.

### More frameworks

v0.1.0 is Expo only. The build, sign, submit and OTA steps are the same for other mobile
stacks, so these come in v0.2.0. Each needs its own project detection, build plan and
failure rules; signing, submit, runners, agents and the TUI are shared.

- **[NitroUI](https://nitro-ui.com/):** Margelo's React + TypeScript framework for native iOS and
  Android apps, which uses its own renderer and Nitro Modules instead of React Native's.
- **Expo Exact.**
- **Flutter:** `flutter build ipa` / `flutter build appbundle`, Flutter version checks on runners.
- **Kotlin (native Android):** Gradle projects without React Native, with the same keystore and
  Play upload flow.
- **Swift (native iOS):** Xcode projects and Swift packages, with the same certificates, profiles
  and App Store Connect upload.

OTA updates use the expo-updates protocol, so they stay Expo-only at first; the others ship through the stores.

## Have an idea?

Open a [feature request](https://github.com/Khalidabdi1/ShipDeck/issues/new). New screens start as a
design on the Doop canvas before any code is written.
