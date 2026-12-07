import { TextAttributes } from "@opentui/core"
import type { ReactNode } from "react"
import { usePaneFocus } from "../focus"
import { color } from "../theme"

export function Pane({
  title,
  focused = false,
  grow = false,
  zone,
  children,
}: {
  title: string
  focused?: boolean
  /** Set on a pane the cursor can move into; it draws focused while the cursor is there. */
  zone?: number
  /** Take the leftover height of the column (log panes); other panes keep their content height. */
  grow?: boolean
  children: ReactNode
}) {
  const isFocused = usePaneFocus(focused, zone)
  const borderColor = isFocused ? color.accent : color.line

  return (
    <box flexDirection="column" flexShrink={grow ? 1 : 0} flexGrow={grow ? 1 : 0} overflow="hidden">
      {/* The native box title cannot render bold text. */}
      <box flexDirection="row" height={1} flexShrink={0}>
        <text fg={borderColor} flexShrink={0}>
          ╭─
        </text>
        <text
          fg={isFocused ? color.accent : color.muted}
          attributes={TextAttributes.BOLD}
          flexShrink={1}
          wrapMode="none"
        >
          {` ${title} `}
        </text>
        <box height={1} minWidth={1} flexGrow={1} border={["top"]} borderColor={borderColor} />
        <text fg={borderColor} flexShrink={0}>
          ╮
        </text>
      </box>
      <box
        flexDirection="column"
        flexGrow={1}
        border={["left", "right", "bottom"]}
        borderStyle="rounded"
        borderColor={borderColor}
        paddingX={2}
      >
        {children}
      </box>
    </box>
  )
}
