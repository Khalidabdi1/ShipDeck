import type { Channel, Update } from "../../core/model"
import { type Column, Pane, Progress, Table } from "../components"
import { age } from "../format"
import { color } from "../theme"
import { NoChannelsNotice } from "./ProblemStates"

const deviceCount = new Intl.NumberFormat("en-US")

/** Doop frame 05 · Update channels and the selected channel's history. */
export function UpdatesScreen({
  channels,
  updates,
  selected,
  width,
  now,
}: {
  channels: Channel[]
  updates: Update[]
  selected: number
  width: number
  now: number
}) {
  const byId = new Map(updates.map((update) => [update.id, update]))
  const channel = channels[selected]
  const history = channel
    ? updates.filter((update) => update.channel === channel.name).sort((a, b) => b.createdAt - a.createdAt)
    : []
  const columns: Column<Channel>[] = [
    { header: "Channel", width: 12, text: (c) => c.name },
    { header: "Runtime", width: 9, text: (c) => c.runtimeVersion },
    {
      header: "Latest update",
      width: 27,
      text: (c) => {
        const update = c.updateId ? byId.get(c.updateId) : undefined
        return update ? `“${update.message}” · ${age(update.createdAt, now)}` : "—"
      },
    },
    {
      header: "Rollout",
      text: () => "100%",
      render: (c, sel, cells) => (
        <box flexDirection="row" gap={1} flexShrink={0}>
          {cells > 5 && <Progress percent={c.rolloutPercent} width={cells - 5} />}
          <text fg={sel ? color.ink : color.muted} wrapMode="none">
            {`${c.rolloutPercent}%`}
          </text>
        </box>
      ),
    },
  ]

  return (
    <>
      <Pane title={`Channels (${channels.length})`} focused>
        {channels.length === 0 ? (
          <NoChannelsNotice />
        ) : (
          <Table
            columns={columns}
            rows={channels}
            selected={selected}
            width={width}
            nameColumn={0}
            cursorWidth={3}
            gap={2}
          />
        )}
      </Pane>
      {channel && (
        <Pane title={`${channel.name} · history`}>
          {history.map((update) => {
            const live = update.id === channel.updateId
            return (
              <text key={update.id} fg={color.muted} wrapMode="none" truncate flexShrink={0}>
                <span fg={color.faint}>{update.id}</span>{" "}
                <span fg={live ? color.ink : color.muted}>{update.message}</span>
                {" · "}
                <span fg={live ? color.ink : color.muted}>{deviceCount.format(update.devices)}</span>
                {update.rolledBack ? " devices left" : ` devices · ${update.rolloutPercent}%`}
                {` · ${age(update.createdAt, now)}`}
              </text>
            )
          })}
        </Pane>
      )}
    </>
  )
}

export const updatesHints = [
  ["p", "Publish"],
  ["%", "Rollout"],
  ["b", "Roll back"],
  ["m", "Promote"],
  ["tab", "Switch"],
  ["?", "Keys"],
] as const
