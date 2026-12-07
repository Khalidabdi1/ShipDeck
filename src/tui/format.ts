import { stringWidth } from "bun"
import type { Build } from "../core/model"
import { layout } from "./theme"

const graphemes = new Intl.Segmenter()

/** Keep the start of a label and reserve the last cell for a Doop ellipsis. */
export function ellipsize(text: string, width: number): string {
  if (width < 1) return ""
  if (stringWidth(text) <= width) return text
  let visible = ""
  let remaining = width - 1
  for (const { segment } of graphemes.segment(text)) {
    remaining -= stringWidth(segment)
    if (remaining < 0) break
    visible += segment
  }
  return `${visible}…`
}

/** Relative age the way the Doop frames write it: 4m, 1h, 2d. */
export function age(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

/** Durations: 0.4s, 18s, 2m 05s, 1h 02m */
export function duration(ms: number): string {
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`
}

export const versionLabel = (b: Pick<Build, "version" | "buildNumber">) => `${b.version} (${b.buildNumber})`

export function buildStatusLabel(b: Build, short = false): string {
  switch (b.state) {
    case "running":
      if (b.progress === undefined) return "building"
      return short ? `${b.progress}%` : `building ${b.progress}%`
    case "ok":
      return "finished"
    case "failed":
      return b.triage?.summary ?? "failed"
    case "canceled":
      return "canceled"
    case "queued":
      return "queued"
  }
}

/** Width available inside a pane in the main column, for a terminal `cols` wide. */
export function paneInnerWidth(cols: number): number {
  return cols - 8 - layout.sidebar - layout.gutter - 2 - 4
}
