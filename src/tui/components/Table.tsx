import { TextAttributes } from "@opentui/core"
import { stringWidth } from "bun"
import type { ReactNode } from "react"
import { color } from "../theme"

export interface Column<Row> {
  header: string
  /** Plain text of the cell, used for sizing (and for rendering when `render` is absent) */
  text: (row: Row) => string
  render?: (row: Row, selected: boolean) => ReactNode
  align?: "left" | "right"
  /** Drops out first when the table is too narrow (compact layout) */
  optional?: boolean
}

export interface TableProps<Row> {
  columns: Column<Row>[]
  rows: Row[]
  /** Index of the row under the cursor, or -1 */
  selected?: number
  /** Total width in columns; leftover space is shared out like an HTML auto table */
  width: number
  /** Column used for the bold accent name on the selected row (Doop: td.name) */
  nameColumn?: number
  gap?: number
}

const CURSOR = 2

/** Natural width of each column: its widest cell. */
export function columnWidths<Row>(columns: Column<Row>[], rows: Row[], width: number, gap: number): number[] {
  const natural = columns.map((c) => Math.max(stringWidth(c.header), ...rows.map((r) => stringWidth(c.text(r)))))
  const used = CURSOR + natural.reduce((a, b) => a + b, 0) + gap * (columns.length - 1)
  const spare = Math.max(0, width - used)
  const total = natural.reduce((a, b) => a + b, 0) || 1
  const widths = natural.map((w) => w + Math.floor((spare * w) / total))
  // Rounding leftovers go to the last column so the right edge lines up.
  const last = widths.length - 1
  if (last >= 0) widths[last] = (widths[last] ?? 0) + (width - CURSOR - widths.reduce((a, b) => a + b, 0) - gap * last)
  return widths
}

/** Drops `optional` columns, last first, until the natural widths fit (Doop frame 15). */
export function fitColumns<Row>(columns: Column<Row>[], rows: Row[], width: number, gap: number): Column<Row>[] {
  const kept = [...columns]
  const natural = (cols: Column<Row>[]) =>
    CURSOR +
    cols.reduce((sum, c) => sum + Math.max(stringWidth(c.header), ...rows.map((r) => stringWidth(c.text(r)))), 0) +
    gap * (cols.length - 1)
  while (natural(kept) > width) {
    const i = kept.findLastIndex((c) => c.optional)
    if (i < 0) break
    kept.splice(i, 1)
  }
  return kept
}

/** A Doop table: bold muted header row, ❯ cursor, selected row in ink with its name column in accent. */
export function Table<Row>({ columns: all, rows, selected = -1, width, nameColumn, gap = 1 }: TableProps<Row>) {
  const columns = fitColumns(all, rows, width, gap)
  const nameIndex = nameColumn === undefined ? undefined : columns.indexOf(all[nameColumn] as Column<Row>)
  const widths = columnWidths(columns, rows, width, gap)
  return (
    <box flexDirection="column">
      <box flexDirection="row" height={1}>
        <box width={CURSOR} flexShrink={0} />
        {columns.map((c, i) => (
          <box
            key={c.header || i}
            width={(widths[i] ?? 0) + (i < columns.length - 1 ? gap : 0)}
            flexShrink={0}
            flexDirection="row"
            justifyContent={c.align === "right" ? "flex-end" : "flex-start"}
            paddingRight={i < columns.length - 1 ? gap : 0}
          >
            <text fg={color.muted} attributes={TextAttributes.BOLD} wrapMode="none">
              {c.header}
            </text>
          </box>
        ))}
      </box>
      {rows.map((row, r) => {
        const sel = r === selected
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
          <box key={r} flexDirection="row" height={1}>
            <text width={CURSOR} fg={color.accent} flexShrink={0}>
              {sel ? "❯" : " "}
            </text>
            {columns.map((c, i) => {
              const w = widths[i] ?? 0
              const isName = sel && nameIndex === i
              return (
                <box
                  key={c.header || i}
                  width={w + (i < columns.length - 1 ? gap : 0)}
                  flexShrink={0}
                  flexDirection="row"
                  justifyContent={c.align === "right" ? "flex-end" : "flex-start"}
                  paddingRight={i < columns.length - 1 ? gap : 0}
                >
                  {c.render ? (
                    c.render(row, sel)
                  ) : (
                    <text
                      fg={isName ? color.accent : sel ? color.ink : color.muted}
                      attributes={isName ? TextAttributes.BOLD : 0}
                      wrapMode="none"
                    >
                      {c.text(row)}
                    </text>
                  )}
                </box>
              )
            })}
          </box>
        )
      })}
    </box>
  )
}
