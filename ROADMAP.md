# Roadmap

ShipDeck is pre-release. This page lists what each version includes and what is done, so you can
see where the project stands and where help is most useful. Ticked items are merged on `main`.
Unticked items aren't done yet, even where some code exists.

The design for every screen is on the Doop canvas
([`IMu6-qZkbe`](https://doop.design/c/IMu6-qZkbe)) and in [`.github/assets/screens`](.github/assets/screens).

## v0.1.0: first release

The goal: one person can build, sign, submit and ship OTA updates for an Expo app with no Expo
account, using their own Mac or Linux machines.

### Terminal UI

- [x] Wordmark, sidebar, panes and key hints, matching the design (Doop components)
- [x] Compact layout for terminals under 100 columns (frame 15)
- [x] Builds list (01), live build log (02), New build picker (03)
- [x] Failed build with error triage (12)
- [x] Runners and toolchain checks (08)
- [x] Credentials (06), Devices (07), Config (09), Env & secrets (13)
- [x] Release notes from git (16)
- [ ] Submit to the App Store and Google Play (04)
- [ ] Updates: channels, rollout and adoption (05)
- [ ] Publish blocked by the native-change guard (14)
- [ ] Agents (19) and agent session with build provenance (20)
- [ ] Keys overlay (10), first run with `eas.json` import (11), problem and empty states (18)
- [ ] Open a real project (today the TUI runs on the `--demo` project)

### Builds

- [x] Project detection: `app.json` / `app.config.*`, Expo SDK, version and build number
- [x] `shipdeck.json` with profiles and inheritance, and an `eas.json` importer
- [x] Build history and logs in a local SQLite store
- [x] Failure triage rules for common Android and iOS errors
- [ ] Local builds: `expo prebuild`, then `xcodebuild` archive/export or Gradle bundle/assemble
- [ ] ssh runners: sync the project with rsync, build remotely, stream the log back
- [ ] Build caches (Gradle, CocoaPods, derived data) with hit/miss reporting
- [ ] Auto-increment build numbers

### Credentials and env

- [x] Encrypted vault (age) in `~/.shipdeck/vault`
- [ ] Vault key stored in the OS keychain (macOS Keychain, Linux Secret Service), as the design states
- [ ] Generate and renew certificates and profiles through the App Store Connect API
- [ ] Import an Android upload keystore
- [ ] Register iOS devices for ad-hoc builds
- [ ] Per-profile env variables, with secrets in the vault and `env pull`

### Submit

- [x] Release notes from conventional commits, counted against store limits
- [ ] Upload to App Store Connect / TestFlight
- [ ] Upload to Google Play (Android Publisher API, tracks)

### Over-the-air updates

- [x] Publish an `expo export` to a folder or S3-compatible storage
- [x] `shipdeck serve`: the expo-updates v1 protocol with code signing
- [x] Channels, per-device rollouts, adoption counts, and rollback that republishes
- [ ] Native-change guard: block a publish when the fingerprint differs from the build's
- [ ] `shipdeck update` and `shipdeck serve` commands wired into the CLI

### Agents and automation

- [ ] `shipdeck mcp`: an MCP server for coding agents, with scoped tokens
- [ ] Permissions (always, ask, never) and an approval queue in the TUI
- [ ] Slack / Discord webhooks for build and update events
- [ ] `shipdeck ci init`: write a GitHub Actions workflow that runs ShipDeck on your runners
- [ ] Headless commands for every action, with `--json` output

### Project

- [x] Single-binary builds for macOS, Linux (glibc and musl) and Windows, published as `shipdeck-cli`
- [x] CI on Linux, macOS and Windows; a release workflow that only runs on a version tag
- [x] AGENTS.md for coding agents
- [ ] README with screenshots, CONTRIBUTING, SECURITY and CODE_OF_CONDUCT
- [ ] Tested end to end on a real Expo app (Android locally; iOS on a Mac with Xcode)

## Later

Planned, not scheduled. These came up during design and were left out to keep v0.1.0 small.

- **Store listing metadata:** screenshots, descriptions and keywords for both stores, kept in the repo.
- **Team vault:** share credentials with teammates, encrypted to each person's key.
- **Monorepos:** switch between several Expo apps in one repository.
- **More triage rules:** a community-maintained list of known build failures and their fixes.

## Have an idea?

Open a [feature request](https://github.com/Khalidabdi1/ShipDeck/issues/new). New screens start as a
design on the Doop canvas before any code is written.
