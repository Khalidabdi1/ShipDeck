import { BorderChars, TextAttributes } from "@opentui/core"
import { color } from "../theme"
import { type KeyHintPair, KeyHints } from "./KeyHint"

const toneColors = { error: color.err, warn: color.warn, info: color.accent }
const borderChars = { ...BorderChars.single, vertical: "▎" }

export function Notice({
  tone,
  title,
  body,
  actions,
  actionGap = 0,
}: {
  tone: keyof typeof toneColors
  title: string
  body: string
  actions?: readonly KeyHintPair[]
  actionGap?: number
}) {
  const fg = toneColors[tone]

  return (
    <box flexDirection="column" border={["left"]} customBorderChars={borderChars} borderColor={fg} paddingLeft={1}>
      <text fg={fg} attributes={TextAttributes.BOLD}>
        {title}
      </text>
      <text fg={color.muted} wrapMode="word">
        {body}
      </text>
      {actions && actions.length > 0 && (
        <>
          {actionGap > 0 && <box height={actionGap} flexShrink={0} />}
          <KeyHints hints={actions} />
        </>
      )}
    </box>
  )
}
