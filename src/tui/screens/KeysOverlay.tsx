import { KeyHint, Pane } from "../components"
import { color } from "../theme"

const groups = [
  {
    title: "EVERYWHERE",
    hints: [
      ["↑↓ ↔", "Move"],
      ["tab", "Next pane"],
      ["1–9", "Jump to section"],
      ["/", "Filter list"],
      ["esc", "Back"],
      ["q", "Quit"],
    ],
  },
  {
    title: "BUILDS & SUBMIT",
    hints: [
      ["n", "New build / submission"],
      ["enter", "Open log"],
      ["r", "Retry"],
      ["c", "Cancel"],
      ["i", "Install on device"],
      ["%", "Rollout percent"],
    ],
  },
  {
    title: "UPDATES & CREDENTIALS",
    hints: [
      ["p", "Publish update"],
      ["b", "Roll back"],
      ["m", "Promote channel"],
      ["g", "Generate credential"],
      ["r", "Renew"],
      ["y", "Copy as CLI command"],
    ],
  },
] as const

/** Doop frame 10 · Centered keyboard reference. */
export function KeysOverlay({ width }: { width: number }) {
  const paneWidth = width >= 90 ? Math.round(width * 0.87) : width
  const columns = paneWidth >= 76 ? 3 : paneWidth >= 58 ? 2 : 1
  const gap = columns === 3 && paneWidth < 82 ? 1 : 2
  const columnWidth = Math.floor((paneWidth - 6 - gap * (columns - 1)) / columns)
  return (
    <box width={paneWidth} flexShrink={0} backgroundColor={color.ground}>
      <Pane title="Keys" focused>
        <box flexDirection="row" flexWrap="wrap" columnGap={gap} rowGap={1}>
          {groups.map(({ title, hints }) => (
            <box
              key={title}
              width={title === "BUILDS & SUBMIT" ? Math.max(24, columnWidth) : columnWidth}
              flexDirection="column"
              flexShrink={0}
            >
              <text fg={color.faint} flexShrink={0}>
                {title}
              </text>
              <box height={1} flexShrink={0} />
              {hints.map(([keyName, label]) => (
                <box key={keyName} flexShrink={0}>
                  <KeyHint keyName={keyName} label={label} />
                </box>
              ))}
            </box>
          ))}
        </box>
      </Pane>
    </box>
  )
}

export const keysOverlayHints = [
  ["shift+/", "Close"],
  ["esc", "Close"],
] as const
