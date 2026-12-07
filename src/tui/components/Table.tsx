import { TextAttributes } from "@opentui/core"
import { stringWidth } from "bun"
import { Fragment, type ReactNode } from "react"
import { ellipsize } from "../format"
import { color } from "../theme"

export interface Column<Row> {
  header: string
  /** Plain text of the cell, used for sizing (and for rendering when `render` is absent) */
  text: (row: Row) => string
  render?: (row: Row, selected: boolean, width: number) => ReactNode
  align?: "left" | "right"
  /** Preferred width in terminal cells, excluding the column gap. */
  width?: number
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
  cursorWidth?: number
  showHeader?: boolean
  groupBy?: (row: Row) => string
  /** A secondary line aligned under the name column. */
  rowDetail?: (row: Row) => string | undefined
}

const CURSOR = 2

/** Natural width of each column: its widest cell. */
function naturalWidth<Row>(column: Column<Row>, rows: Row[]): number {
  return column.width ?? Math.max(stringWidth(column.header), ...rows.map((row) => stringWidth(column.text(row))))
}

export function columnWidths<Row>(
  columns: Column<Row>[],
  rows: Row[],
  width: number,
  gap: number,
  cursorWidth = CURSOR,
): number[] {
  const natural = columns.map((c) => naturalWidth(c, rows))
  if (columns.some((c) => c.width !== undefined)) {
    const available = Math.max(0, width - cursorWidth - gap * (columns.length - 1))
    const preferred = natural.reduce((sum, w) => sum + w, 0)
    const flexible = columns.findLastIndex((c) => c.width === undefined)
    const widths = natural.map((w) => (preferred > available ? Math.floor((w * available) / preferred) : w))
    const last = flexible < 0 ? widths.length - 1 : flexible
    widths[last] = (widths[last] ?? 0) + available - widths.reduce((sum, w) => sum + w, 0)
    return widths
  }
  const used = cursorWidth + natural.reduce((a, b) => a + b, 0) + gap * (columns.length - 1)
  const spare = Math.max(0, width - used)
  const total = natural.reduce((a, b) => a + b, 0) || 1
  const widths = natural.map((w) => w + Math.floor((spare * w) / total))
  // Rounding leftovers go to the last column so the right edge lines up.
  const last = widths.length - 1
  if (last >= 0)
    widths[last] = (widths[last] ?? 0) + (width - cursorWidth - widths.reduce((a, b) => a + b, 0) - gap * last)
  return widths
}

/** Drops `optional` columns, last first, until the natural widths fit (Doop frame 15). */
export function fitColumns<Row>(
  columns: Column<Row>[],
  rows: Row[],
  width: number,
  gap: number,
  cursorWidth = CURSOR,
): Column<Row>[] {
  const kept = [...columns]
  const natural = (cols: Column<Row>[]) =>
    cursorWidth + cols.reduce((sum, c) => sum + naturalWidth(c, rows), 0) + gap * (cols.length - 1)
  while (natural(kept) > width) {
    const i = kept.findLastIndex((c) => c.optional)
    if (i < 0) break
    kept.splice(i, 1)
  }
  return kept
}

/** A Doop table: bold muted header row, ❯ cursor, selected row in ink with its name column in accent. */
export function Table<Row>({
  columns: all,
  rows,
  selected = -1,
  width,
  nameColumn,
  gap = 1,
  cursorWidth = CURSOR,
  showHeader = true,
  groupBy,
  rowDetail,
}: TableProps<Row>) {
  const columns = fitColumns(all, rows, width, gap, cursorWidth)
  const nameIndex = nameColumn === undefined ? undefined : columns.indexOf(all[nameColumn] as Column<Row>)
  const widths = columnWidths(columns, rows, width, gap, cursorWidth)
  const detailOffset = cursorWidth + widths.slice(0, Math.max(0, nameIndex ?? 0)).reduce((sum, w) => sum + w + gap, 0)
  const truncate = columns.some((c) => c.width !== undefined)
  return (
    <box flexDirection="column">
      {showHeader && (
        <box flexDirection="row" height={1} flexShrink={0}>
          <box width={cursorWidth} flexShrink={0} />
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
                {truncate ? ellipsize(c.header, widths[i] ?? 0) : c.header}
              </text>
            </box>
          ))}
        </box>
      )}
      {rows.map((row, r) => {
        const sel = r === selected
        const previous = rows[r - 1]
        const group = groupBy?.(row)
        const detail = rowDetail?.(row)
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
          <Fragment key={r}>
            {group && (previous === undefined || group !== groupBy?.(previous)) && (
              <box paddingLeft={cursorWidth} flexShrink={0}>
                <text fg={color.faint} wrapMode="none">
                  {ellipsize(group, width - cursorWidth)}
                </text>
              </box>
            )}
            <box flexDirection="row" height={1} flexShrink={0}>
              <text width={cursorWidth} fg={color.accent} flexShrink={0}>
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
                      c.render(row, sel, w)
                    ) : (
                      <text
                        fg={isName ? color.accent : sel ? color.ink : color.muted}
                        attributes={isName ? TextAttributes.BOLD : 0}
                        wrapMode="none"
                      >
                        {truncate ? ellipsize(c.text(row), w) : c.text(row)}
                      </text>
                    )}
                  </box>
                )
              })}
            </box>
            {detail && (
              <box paddingLeft={detailOffset} flexShrink={0}>
                <text fg={color.faint} wrapMode="word">
                  {detail}
                </text>
              </box>
            )}
          </Fragment>
        )
      })}
    </box>
  )
}
