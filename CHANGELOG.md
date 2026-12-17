# Changelog

## [0.2.0] - 2026-12-17

ShipDeck isn't Expo-only any more: build and submit Expo Exact, Flutter, Swift and Kotlin apps too.

- Detect and build Expo Exact, Flutter, Swift, and Kotlin projects alongside Expo with the runner's installed toolchains. ShipDeck never installs a toolchain; a missing one stops the build with where to get it.
- Submit an existing IPA to App Store Connect or AAB to Google Play with the same human confirmation as a ShipDeck build.
- Upload IPAs through the App Store Connect API by default without Xcode. Submissions show Apple's upload ID, support `--no-wait`, and can use `--via altool` on macOS.
- Warn when Xcode is older than Apple's minimum for App Store uploads (Xcode 26 now, Xcode 27 from April 2027).
- Framework badges in the TUI: Builds, New build, Runners (what each machine can build), First run and new problem states.
- The Keys overlay opens with shift+/ in terminals that use the kitty keyboard protocol, and the footer now says shift+/.
- `shipdeck --demo exact` and `--demo swift`, plus `bun run demo`, `demo:exact` and `demo:swift` from source.

## [0.1.0] - 2026-12-08

The first release: build, sign, submit and ship OTA updates for Expo apps from your terminal, with no account and no server.

- Cache Gradle builds, CocoaPods sandboxes, and Xcode derived data on local runners. Show cache hits and estimated time saved in build logs, and inspect or clear local caches with `shipdeck cache`.
- Check Java and the Android SDK before local Expo builds, and pass Android signing properties to Gradle through the environment. Document the Expo configuration for TestFlight and Google Play.

- Manage vault-backed signing and store credentials, register iOS devices, and submit builds to App Store Connect or Google Play from the CLI and terminal UI. Sign iOS device archives and Android release builds locally, with setup commands in the build failure card when signing credentials are missing.

- Publish fingerprint-guarded Expo updates to a folder or S3, serve Expo manifests and assets, and change rollouts or roll back from the CLI and terminal UI. Successful local builds save a fingerprint when Expo's fingerprint tooling is installed.
- Manage profile environment variables and vault-backed secrets with `shipdeck env` and the Env screen. Generate GitHub Actions workflows with `shipdeck ci init`, inspect a secret-free deck with `shipdeck status --json`, and configure webhooks for completed builds and OTA publishes.

- Build Expo apps locally from the terminal UI or `shipdeck build` for iOS, Android, or both. Keep per-build artifacts and logs, inspect failures, retry or cancel from the deck, and apply profile build-number bumps to the native build.

- Wire up terminal shortcuts for build triage, release notes, agent permissions, and other deck actions. Show timed footer feedback, keep demo changes in memory, and mask revealed environment values after ten seconds.

- Add Submit and Updates to the terminal UI, including store accounts, rollout progress, and update history.
- Open release notes with `w` from Submit. In the demo, `p` from Updates opens the blocked publish and its native fingerprint changes.
- Open keyboard help from any screen with `?` and close it with `?` or Escape.
- Add project setup, agent permissions and session provenance, demo approval controls, and reusable notices for common problems.
