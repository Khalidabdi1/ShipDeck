# Contributing to ShipDeck

Thanks for taking the time to contribute. This guide covers where things live, how to check a
change, and what to include in a pull request. Please follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Bug fix?** Open a [bug report](https://github.com/Khalidabdi1/ShipDeck/issues/new?template=bug_report.yml)
  with steps to reproduce it, then send the fix.
- **New feature or UI change?** Check the [roadmap](ROADMAP.md) and open a
  [feature request](https://github.com/Khalidabdi1/ShipDeck/issues/new?template=feature_request.yml)
  first. New screens start on the Doop canvas.
- **Documentation or a typo?** Straight to a pull request.

## Getting set up

Use the Bun version pinned in [`.bun-version`](.bun-version). Install once at the repo root.

```sh
git clone https://github.com/Khalidabdi1/ShipDeck.git
cd ShipDeck
bun install
bun run demo
```

The built-in demo gives you sample builds, runners, credentials and update channels to work with.

| Command | What it does |
| --- | --- |
| `bun run demo` | Open the terminal UI with the Expo demo data |
| `bun run demo:exact`, `bun run demo:swift` | Open the Expo Exact or Swift demo |
| `bun run check` | Run typechecking, lint and all tests |
| `bun run typecheck` | Run the TypeScript compiler without emitting files |
| `bun run lint` | Check the repo with Biome |
| `bun test` | Run all tests, or pass a folder such as `test/core/updates` |
| `bun scripts/preview.tsx <name> [cols] [rows]` | Render a screen to SVG and text in `dist/preview/` |
| `bun run build` | Compile the binary for this machine into `dist/bin/` |

### Where things live

```text
src/cli/                  Entry point and command dispatch
src/core/                 Project detection, config, SQLite, vault, triage and updates
src/tui/app/              Shells, keyboard handling and routing
src/tui/components/       Shared panes, tables, status glyphs and key hints
src/tui/screens/          Screens and their footer hints
src/tui/theme.ts          Doop colour and layout tokens
test/                     Bun tests, including screen rendering tests
scripts/                  Screen previews and release tooling
npm/launcher/             Node launcher for the shipdeck-cli package
.github/assets/screens/   Doop frame exports
```

## The design is the spec

Open the matching Doop frame PNG in `.github/assets/screens/` before touching a screen. Match
the labels, columns, order, pane titles, focus, colours and footer hints. Reuse the shared
components for borders, tables, status glyphs and key hints. Use `color` from
`src/tui/theme.ts` for every UI colour. Keep all UI hex colours in `theme.ts`.
[Doop canvas](https://doop.design/c/IMu6-qZkbe)

Run `bun scripts/preview.tsx <name>` and compare the output with the frame line by line. If a
terminal limitation prevents an exact match, explain it in the pull request. For a new screen,
add its preview entry and a case in `test/screens.test.tsx`.
[Component sizing and layout](docs/design/COMPONENTS.md)

### OpenTUI conventions

- Put only strings and `<span>` or `<b>` inside `<text>`. Put components that render their own
  `<text>` next to each other in a row `<box>`.
- Set `flexShrink={0}` on fixed rows. Pass the pane's inner width as the screen's `width` prop
  using `paneInnerWidth(cols)`.
- Use `testRender` from `@opentui/react/test-utils` for off-screen tests and set
  `globalThis.IS_REACT_ACT_ENVIRONMENT = false`.

## Code conventions

- Use strict TypeScript and ESM. Avoid `any` and non-null assertions. Biome uses two spaces,
  double quotes and no semicolons.
- Keep shared types in `src/core/model.ts`. Add optional fields to preserve compatibility.
  Keep UI imports out of core. The TUI renders a `Deck` snapshot from `src/core/deck.ts`.
- Run external tools through `Bun.spawn` with argument arrays, `stdin: "ignore"` and a timeout.
  Keep user input out of shell command strings.
- Bind SQL values as parameters and use column names from the fixed schema.
- Explain any new dependency in the PR. ShipDeck compiles to single binaries for seven targets.
  Use doc comments to explain why the code works as it does and record protocol or store requirements.

### Secrets and approvals

Keep signing keys, keystores, API keys and environment secrets in the age vault. Keep secret
values out of logs, SQLite, test snapshots and error messages. Mask secrets in the UI except
for the explicit 10-second reveal on the Env screen.

The agent integration is planned for v0.1.0. Scope agent tokens to their permissions and
require human approval for every store submission and production publish.

## Commits and pull requests

Keep each PR to one logical change. Use [Conventional Commits](https://www.conventionalcommits.org/)
with a scope where it helps. Make the message say why the change matters.

```text
fix(vault): preserve access to vaults created without a keychain
docs(readme): show how to run the demo from source
```

### Pull request checklist

- Run `bun run check`. Every commit should leave it green.
- For UI changes, include the rendered preview and link the matching Doop frame.
- Update the docs and [CHANGELOG.md](CHANGELOG.md) when behaviour changes for users.
- Fill in the [PR template](.github/PULL_REQUEST_TEMPLATE.md) with what changed and how you
  verified it.

### Coding agents and releases

Codex and other coding agents must read [AGENTS.md](AGENTS.md) before editing. Agents working
for the maintainer may commit, push, tag or publish only when the maintainer explicitly asks
in the current session.

Never bump the version or tag a release. The maintainer does that. Wait for the maintainer's
explicit go-ahead before running the Release workflow or publishing to npm.

## Reporting a security issue

Report vulnerabilities privately through GitHub Security Advisories. Keep vulnerability details
out of public issues and pull requests. [Security policy](SECURITY.md)

## Licence

By contributing, you agree that your contributions will be licensed under the
[MIT Licence](LICENSE).
