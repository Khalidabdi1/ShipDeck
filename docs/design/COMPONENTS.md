# TUI components (from Doop)

The TUI is a 1:1 translation of the Doop canvas **ShipDeck — CLI design** (`IMu6-qZkbe`). Each Doop
component has a React component of the same name in `src/tui/components/`. All colours come from
`src/tui/theme.ts` (`color.*`). The px → cell conversion is: 1 column ≈ 9px, 1 row ≈ 24px.

| Component | Props | Terminal rendering |
|---|---|---|
| `Wordmark` | – | 4 rows of half blocks generated from the Doop SVG (`wordmark-data.ts`). |
| `NavItem` | `label`, `count?`, `active?` | 2-col left gutter. Active: `▌` in `muted` at col 0, label in `accent`. Inactive: label `muted`. Count after one space in `faint`, e.g. `Builds (1)`. |
| `Pane` | `title`, `focused?`, `children` | Rounded border (`╭╮╰╯`), title set into the top border with one space either side, starting after `╭─`. Border + title `line`/`muted` (bold title), both `accent` when focused. Inner padding: 2 cols left/right, 0 rows top/bottom. |
| `KeyHint` | `keyName`, `label` | `keyName` in `accent`, one space, `label` in `muted`. |
| `KeyHints` | `hints: [key, label][]` | A row of `KeyHint`s separated by 3 spaces (26px). |
| `Status` | `state: ok\|running\|failed\|queued\|canceled`, `label` | Glyph + space + label, all one colour: ok `✓` `ok`; running `◐` `info`; failed `✕` `err`; queued `…` `muted`; canceled `–` `faint`. |
| `Platform` | `os: ios\|android` | `iOS` in `info`, `AND` in `ok`. |
| `Progress` | `percent` (0–100), `width` (cols) | Filled part `█` with a per-cell gradient from `accentDim` to `accent`; the rest `╌` (dotted track) in `line`. |
| `Option` | `label`, `hint?`, `selected?` | `❯` (accent, only when selected) then space, `◉` accent / `○` muted, space, label padded to 13 cols (ink + bold when selected, else muted), hint in `faint`. |
| `Notice` | `tone: error\|warn\|info`, `title`, `body`, `actions?` (KeyHint pairs) | Left bar `▎` in tone colour on every line (err / warn / accent), 1 space, bold title in tone colour, body in `muted`, then a `KeyHints` row if actions. |
| `Actor` | `kind: agent\|ci\|human`, `name` | agent: `◆ name` in `accent`; ci: `◇ name` in `info`; human: `@` in `faint` + space + name in `ink`. |
| `Rule` | – | A full-width horizontal line `─` in `line` (the divider under the wordmark). |

Screen layout (every TUI screen, Doop frames 01–20): the terminal title is set to
`shipdeck — <project path>`; the body has 4 cols of horizontal padding and 1 row of top padding; the
wordmark; one empty row; a `Rule`; one empty row; then a row with the sidebar (19 cols) + 3-col gutter
+ the main column of stacked panes separated by one empty row; then one empty row and the footer
`KeyHints`. Below 100 columns the compact layout (frame 15) replaces the wordmark and sidebar.
