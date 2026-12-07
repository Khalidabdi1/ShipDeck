import { color } from "../theme"

export type KeyHintPair = readonly [key: string, label: string]

export function KeyHint({ keyName, label }: { keyName: string; label: string }) {
  return (
    <text>
      <span fg={color.accent}>{keyName}</span>
      <span fg={color.muted}>{` ${label}`}</span>
    </text>
  )
}

export function KeyHints({ hints }: { hints: readonly KeyHintPair[] }) {
  return (
    <box flexDirection="row" gap={3}>
      {hints.map(([keyName, label], i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: display-only hints can repeat and have no identity
        <KeyHint key={i} keyName={keyName} label={label} />
      ))}
    </box>
  )
}
