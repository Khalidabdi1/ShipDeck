import { TextAttributes } from "@opentui/core"
import { stringWidth } from "bun"
import { color } from "../theme"

export function Option({ label, hint, selected = false }: { label: string; hint?: string; selected?: boolean }) {
  const padding = " ".repeat(Math.max(0, 13 - stringWidth(label)))

  return (
    <text>
      <span fg={selected ? color.accent : color.muted}>{selected ? "❯ ◉ " : "  ○ "}</span>
      <span fg={selected ? color.ink : color.muted} attributes={selected ? TextAttributes.BOLD : 0}>
        {label}
      </span>
      {hint !== undefined && <span fg={color.faint}>{padding + hint}</span>}
    </text>
  )
}
