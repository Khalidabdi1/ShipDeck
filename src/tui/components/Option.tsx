import { TextAttributes } from "@opentui/core"
import { stringWidth } from "bun"
import { color } from "../theme"

export function Option({
  label,
  hint,
  selected = false,
  labelWidth = 13,
  cursorGap = 1,
}: {
  label: string
  hint?: string
  selected?: boolean
  labelWidth?: number
  cursorGap?: number
}) {
  const padding = " ".repeat(Math.max(0, labelWidth - stringWidth(label)))

  return (
    <text flexShrink={0}>
      <span
        fg={selected ? color.accent : color.muted}
      >{`${selected ? "❯" : " "}${" ".repeat(cursorGap)}${selected ? "◉" : "○"} `}</span>
      <span fg={selected ? color.ink : color.muted} attributes={selected ? TextAttributes.BOLD : 0}>
        {label}
      </span>
      {hint !== undefined && <span fg={color.faint}>{padding + hint}</span>}
    </text>
  )
}
