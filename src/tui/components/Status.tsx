import { color } from "../theme"

const styles = {
  ok: { glyph: "✓", fg: color.ok },
  running: { glyph: "◐", fg: color.info },
  failed: { glyph: "✕", fg: color.err },
  queued: { glyph: "…", fg: color.muted },
  canceled: { glyph: "–", fg: color.faint },
}

export function Status({ state, label }: { state: keyof typeof styles; label: string }) {
  const { glyph, fg } = styles[state]
  return <text fg={fg}>{`${glyph} ${label}`}</text>
}
