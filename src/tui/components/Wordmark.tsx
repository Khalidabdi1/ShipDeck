import { WORDMARK_MODULES } from "../wordmark-data"

type Cell = { char: string; fg?: string; bg?: string }

/**
 * Converts the module grid into terminal cells. A terminal cell is about twice as tall as it is
 * wide, so one cell holds two modules stacked (upper and lower half). That keeps every module square.
 */
export function wordmarkRows(modules: readonly (readonly (string | null)[])[] = WORDMARK_MODULES): Cell[][] {
  const rows: Cell[][] = []
  for (let r = 0; r < modules.length; r += 2) {
    const top = modules[r] ?? []
    const bottom = modules[r + 1] ?? []
    const width = Math.max(top.length, bottom.length)
    const cells: Cell[] = []
    for (let c = 0; c < width; c++) {
      const t = top[c] ?? null
      const b = bottom[c] ?? null
      if (t && b) cells.push(t === b ? { char: "█", fg: t } : { char: "▀", fg: t, bg: b })
      else if (t) cells.push({ char: "▀", fg: t })
      else if (b) cells.push({ char: "▄", fg: b })
      else cells.push({ char: " " })
    }
    rows.push(cells)
  }
  return rows
}

/** Groups neighbouring cells with the same colours so each row renders as a few spans. */
function runs(cells: Cell[]): Cell[] {
  const out: Cell[] = []
  for (const cell of cells) {
    const last = out[out.length - 1]
    if (last && last.fg === cell.fg && last.bg === cell.bg) last.char += cell.char
    else out.push({ ...cell })
  }
  return out
}

/** The ShipDeck wordmark, as drawn in Doop: OpenCode-style 4×7 letters, white fading to violet. */
export function Wordmark() {
  const rows = wordmarkRows()
  return (
    <box flexDirection="column" flexShrink={0}>
      {rows.map((cells, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are static
        <text key={i}>
          {runs(cells).map((run, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: runs are static
            <span key={j} fg={run.fg} bg={run.bg}>
              {run.char}
            </span>
          ))}
        </text>
      ))}
    </box>
  )
}
