import { stringWidth } from "bun"
import type { ConfigEntry } from "../../core/model"
import { type Column, Pane, Table } from "../components"
import { ellipsize } from "../format"
import { color } from "../theme"

const columns: Column<ConfigEntry>[] = [
  { header: "", width: 30, text: (entry) => entry.key },
  {
    header: "",
    width: 43,
    text: (entry) => entry.value,
    render: (entry, selected, width) => {
      const available = width - (selected ? 2 : 0)
      const value = ellipsize(entry.value, available)
      const note = entry.note ? ellipsize(` (${entry.note})`, available - stringWidth(value)) : ""
      return (
        <box
          flexDirection="row"
          width={width}
          flexShrink={0}
          backgroundColor={selected ? color.line : undefined}
          paddingX={selected ? 1 : 0}
        >
          <text fg={color.ink} wrapMode="none">
            {value}
            <span fg={color.faint}>{note}</span>
          </text>
        </box>
      )
    },
  },
]

/** Doop frame 09 · Config. */
export function ConfigScreen({ config, selected, width }: { config: ConfigEntry[]; selected: number; width: number }) {
  const project = config.filter((entry) => entry.scope !== "machine")
  const machine = config.filter((entry) => entry.scope === "machine")

  return (
    <>
      <Pane title="Project · shipdeck.json" focused>
        <Table columns={columns} rows={project} selected={selected} width={width} nameColumn={0} showHeader={false} />
        <box height={1} flexShrink={0} />
        <text fg={color.faint} wrapMode="word" flexShrink={0}>
          {"Saved to "}
          <span fg={color.ink}>./shipdeck.json</span>
          {" (commit it). Profiles also read from "}
          <span fg={color.ink}>eas.json</span>
          {" if present."}
        </text>
      </Pane>
      <Pane title="This machine · ~/.config/shipdeck/config.json">
        <Table columns={columns} rows={machine} width={width} showHeader={false} />
      </Pane>
    </>
  )
}

export const configHints = [
  ["↑↓", "Move"],
  ["enter", "Edit value"],
  ["e", "Open in $EDITOR"],
  ["v", "Validate"],
  ["tab", "Switch"],
  ["?", "Keys"],
] as const
