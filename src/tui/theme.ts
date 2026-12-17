/**
 * Design tokens, copied 1:1 from the Doop canvas "ShipDeck — CLI design" (IMu6-qZkbe).
 * Every colour in the TUI comes from here. Change a token in Doop first, then here.
 */
export const color = {
  /** Terminal background */
  ground: "#0a0810",
  /** Window surface behind the ground (Doop frame background) */
  surface: "#121018",
  /** Pane borders and rules */
  line: "#3a3641",
  /** Primary text */
  ink: "#ddd8ea",
  /** Secondary text, inactive nav labels */
  muted: "#8f899c",
  /** Tertiary text, counts, hints */
  faint: "#5c5666",
  /** Focus: focused pane border, cursor, keys, active nav */
  accent: "#a78bfa",
  /** Deep violet: progress fill start, wordmark shade */
  accentDim: "#5b45a2",
  /** Success */
  ok: "#86d6a2",
  /** Failure */
  err: "#ef6a5a",
  /** Running, info, iOS */
  info: "#8fb0cc",
  /** Warnings: expiring credentials, blocked publish */
  warn: "#d9b45a",
  /** Framework identity colours (Doop --color-fw-*). Identity only, never a state. */
  fwExpo: "#e4e1ec",
  fwExact: "#5fcfc4",
  fwFlutter: "#5aa9f0",
  fwSwift: "#f2895b",
  fwKotlin: "#e27bd0",
  /** The failing log line: err at 14% over ground (Doop: color-mix(err 14%, transparent)) */
  errWash: "#2a161a",
} as const

export type ColorName = keyof typeof color

/** Layout constants, converted from the Doop px grid (15px mono ≈ 9px per column, 24px per row). */
export const layout = {
  /** Sidebar width (170px) */
  sidebar: 19,
  /** Gap between sidebar and main column (28px) */
  gutter: 3,
  /** Gap between stacked panes (26px ≈ one row) */
  paneGap: 1,
  /** Under this many columns the compact layout takes over (Doop frame 15) */
  compactBelow: 100,
} as const
