import { TextAttributes } from "@opentui/core"
import type { ReactNode } from "react"
import { color } from "../theme"

export function Pane({ title, focused = false, children }: { title: string; focused?: boolean; children: ReactNode }) {
  const borderColor = focused ? color.accent : color.line

  return (
    <box flexDirection="column">
      {/* The native box title cannot render bold text. */}
      <box flexDirection="row" height={1} flexShrink={0}>
        <text fg={borderColor} flexShrink={0}>
          ╭─
        </text>
        <text fg={focused ? color.accent : color.muted} attributes={TextAttributes.BOLD} flexShrink={1} wrapMode="none">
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
