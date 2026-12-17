# AGENTS.md

Guidance for AI coding agents (Codex, Claude Code, Cursor and others) working in this repository.
Humans should read [CONTRIBUTING.md](CONTRIBUTING.md); everything here applies to them too.

## What ShipDeck is

A self-hosted, open-source alternative to Expo EAS: build, sign, submit and ship over-the-air updates
for Expo apps from a terminal UI (`shipdeck`) or headless commands. There is no ShipDeck server and no
account. Builds run on this machine or on ssh runners, secrets stay in an encrypted local vault, and
updates are served from your own storage.

## Commands

```sh
bun install                    # Bun >= 1.3.14 (see .bun-version)
bun run demo                   # open the TUI on the Expo demo (demo:exact, demo:swift for the others)
bun run check                  # typecheck + lint + tests: must pass before every commit
bun run typecheck              # tsc --noEmit
bun run lint                   # biome check .   (bunx biome check --write <paths> to fix)
bun test                       # all tests; bun test test/core/updates for one folder
bun scripts/preview.tsx <name> [cols] [rows]   # render a screen to dist/preview/<name>.svg + text
bun run build                  # compile a single binary for this machine into dist/bin/
```

Run `bun run check` yourself before saying a change is done. Type errors in files you didn't run
tests for still count.

## Layout

```
src/cli/          entry point, argument parsing, headless commands
src/tui/          the OpenTUI (React) app
  theme.ts        every colour and layout constant: the Doop design tokens
  components/     Pane, Table, NavItem, KeyHints, Status, Platform, Progress, Option, Notice, Actor, Wordmark
  screens/        one file per Doop frame, plus its `<name>Hints` footer
  app/            Shell (wordmark, sidebar, footer), CompactShell (< 100 columns), App (keys, routing)
src/core/         everything that isn't UI: model, config, store (SQLite), vault, project,
                  build/ (triage), updates/ (publish, serve, storage), releasenotes, demo data
test/             bun tests mirroring src/; test/screens.test.tsx renders screens against the design
scripts/          preview.tsx and previews.tsx (screen previews), release/ (binaries + npm packages)
npm/launcher/     the Node launcher published as `shipdeck-cli`
.github/assets/screens/   PNG exports of every Doop design frame: the reference for each screen
```

## The design is the spec

The UI was designed first on the Doop canvas `IMu6-qZkbe` (https://doop.design/c/IMu6-qZkbe) and
approved. Every screen must match its frame: same labels, columns, order, pane titles, focus, colours
and footer hints. **A screen that differs from its frame is a bug**, even if it looks better.

- The frame images are in `.github/assets/screens/NN-name.png`. Open the matching one before you
  touch a screen.
- Colours come only from `color` in `src/tui/theme.ts`. No hex literals in screens or components.
- Reuse the components. Never redraw a pane border, table, status glyph or key hint by hand.
- Sizes: one terminal column is about 9 px of the design and one row about 24 px
  (see `docs/design/COMPONENTS.md`).
- Check your work with `bun scripts/preview.tsx <name>` and compare it with the PNG line by line.
  Add a preview entry and a case in `test/screens.test.tsx` for any new screen.
- If the terminal genuinely can't reproduce something, keep as close as possible and say so in
  your summary. Don't quietly change the design.

## OpenTUI rules learned the hard way

- `<text>` may contain only strings and `<span>`/`<b>`. Never put a component that renders
  `<text>` inside another `<text>`: put them side by side in `<box flexDirection="row">`.
- Give fixed rows `flexShrink={0}`, or short terminals squash them.
- Screens take the pane's inner width as a `width` prop (`paneInnerWidth(cols)` in `format.ts`).
- `testRender` from `@opentui/react/test-utils` renders off-screen. Set
  `globalThis.IS_REACT_ACT_ENVIRONMENT = false` in tests.

## Code conventions

- TypeScript strict, ESM, no `any`, no non-null `!`. Biome formats: 2 spaces, double quotes, no semicolons.
- Shared types live in `src/core/model.ts`. Add optional fields rather than renaming or removing.
- Core code doesn't import from `src/tui`. The TUI renders a `Deck` snapshot from `src/core/deck.ts`.
- External tools (git, xcodebuild, gradle, ssh, expo) run through `Bun.spawn` with
  `stdin: "ignore"` and a timeout. Never pass user input through a shell string.
- SQL uses bound parameters only. Column names come from the fixed schema.
- New dependencies need a reason: the app is compiled into single binaries for 7 platforms.
- Write doc comments that say why, and what a protocol or store requires.

## Security

- Signing keys, keystores, API keys and env secrets live in the vault (`src/core/vault.ts`, age
  encryption). Never write them to logs, the SQLite store, test snapshots or error messages.
- Secrets are masked in the UI except for an explicit 10-second reveal (Env screen, `v`).
- Agents that connect through `shipdeck mcp` get scoped tokens. Store submissions and production
  publishes always wait for a human approval. Never add a path around that.

## Git and releases

- Small, focused commits with a clear message that says why. Each commit leaves `bun run check` green.
- Agents working for the maintainer (Codex included) do not commit, push, tag or publish unless
  the maintainer asks them to in that session.
- **Never bump the version, push a `v*` tag or run the Release workflow without the maintainer's
  explicit go-ahead.** Publishing to npm is irreversible.
- `CHANGELOG.md` gets an entry for user-visible changes.
