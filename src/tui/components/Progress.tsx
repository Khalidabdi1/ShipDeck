import { RGBA } from "@opentui/core"
import { color } from "../theme"

const start = RGBA.fromHex(color.accentDim)
const end = RGBA.fromHex(color.accent)

export function Progress({ percent, width }: { percent: number; width: number }) {
  const filled = Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)
  const cells = Array.from({ length: filled }, (_, column) => {
    const fraction = column / Math.max(1, filled - 1)
    const fg = RGBA.fromValues(
      start.r + (end.r - start.r) * fraction,
      start.g + (end.g - start.g) * fraction,
      start.b + (end.b - start.b) * fraction,
    )
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: each cell is identified by its column
      <span key={column} fg={fg}>
        █
      </span>
    )
  })

  return (
    <text>
      {cells}
      <span fg={color.line}>{"╌".repeat(width - filled)}</span>
    </text>
  )
}
