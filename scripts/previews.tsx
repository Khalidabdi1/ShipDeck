import type { ReactNode } from "react"
import { Wordmark } from "../src/tui/components/Wordmark"
import { color } from "../src/tui/theme"

export const previews: Record<string, { width: number; height: number; node: () => ReactNode }> = {
  wordmark: {
    width: 44,
    height: 6,
    node: () => (
      <box padding={1} backgroundColor={color.ground}>
        <Wordmark />
      </box>
    ),
  },
}
