import { color } from "../theme"

const styles = {
  waiting: { glyph: "?", fg: color.warn },
  ok: { glyph: "✓", fg: color.ok },
  running: { glyph: "◐", fg: color.info },
  failed: { glyph: "✕", fg: color.err },
  queued: { glyph: "…", fg: color.muted },
  canceled: { glyph: "–", fg: color.faint },
}

export function Status({ state, label, glyph: override }: { state: keyof typeof styles; label?: string; glyph?: "×" }) {
  const { glyph, fg } = styles[state]
  return <text fg={fg}>{`${override ?? glyph}${label ? ` ${label}` : ""}`}</text>
}
