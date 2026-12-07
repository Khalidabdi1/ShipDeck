import { createContext, useContext } from "react"

/**
 * Where the keyboard is, torlink-style: the sidebar or the content, and inside the content which
 * pane ("zone") the cursor is in. Panes read it to draw the focused border; without a provider
 * (previews, tests) every pane keeps the `focused` its screen gives it, as in the Doop frames.
 */
export interface Focus {
  region: "sidebar" | "content"
  /** Index of the pane holding the cursor, counted top to bottom among the screen's lists */
  zone: number
}

export const FocusContext = createContext<Focus | null>(null)

/** Whether a pane draws as focused. `zone` marks a pane the cursor can move into. */
export function usePaneFocus(focused: boolean, zone?: number): boolean {
  const focus = useContext(FocusContext)
  if (!focus) return focused
  if (focus.region !== "content") return false
  return zone === undefined ? focused : focus.zone === zone
}

/**
 * One step of the cursor across a screen's lists. Moving past the last row of a pane continues
 * into the next pane below, and past the last pane wraps to the top (torlink's wrapStep).
 */
export function stepCursor(zones: readonly number[], at: { zone: number; row: number }, delta: 1 | -1) {
  const filled = zones.map((rows, zone) => ({ rows, zone })).filter((z) => z.rows > 0)
  if (filled.length === 0) return { zone: 0, row: 0 }
  let i = Math.max(
    0,
    filled.findIndex((z) => z.zone === at.zone),
  )
  const current = filled[i] ?? filled[0]
  const row = Math.min(at.row, (current?.rows ?? 1) - 1) + delta
  if (current && row >= 0 && row < current.rows) return { zone: current.zone, row }
  i = (i + delta + filled.length) % filled.length
  const next = filled[i] ?? filled[0]
  if (!next) return { zone: 0, row: 0 }
  return { zone: next.zone, row: delta === 1 ? 0 : next.rows - 1 }
}
