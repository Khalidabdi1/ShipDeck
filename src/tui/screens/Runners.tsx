import { canBuild, frameworkChecks } from "../../core/frameworks/capability"
import type { Build, BuildState, Runner } from "../../core/model"
import { type Column, Framework, Pane, Status, Table } from "../components"
import { age } from "../format"
import { color } from "../theme"

export const gb = (bytes: number) => `${(bytes / 1e9).toFixed(bytes >= 100e9 ? 0 : 1)} GB`

export function runnerHost(r: Runner): string {
  const os = r.os === "macos" ? `macOS ${r.osVersion}` : r.osVersion
  if (r.kind === "local")
    return [r.os === "macos" ? "this Mac" : "this machine", os, r.chip].filter(Boolean).join(" · ")
  return `${r.host ?? r.id} · ${os}`
}

/** The short host in the Runners table (Doop frame 26): "this Mac", or user@host. */
export function runnerHostShort(r: Runner): string {
  if (r.kind === "local") return r.os === "macos" ? "this Mac" : "this machine"
  return r.host ?? r.id
}

export function runnerPlatforms(r: Runner): string {
  if (r.os === "linux") return "Android"
  return r.androidSdk ? "iOS, Android" : "iOS"
}

export function runnerState(r: Runner, builds: Build[]): { state: BuildState; label: string } {
  if (!r.online) return { state: "failed", label: "unreachable" }
  const running = builds.find((b) => b.runner === r.id && b.state === "running")
  if (running) return { state: "running", label: `busy #${running.id}` }
  return { state: "ok", label: "idle" }
}

/** Doop frame 26 · Runners (v0.2: toolchain by framework; supersedes frame 08). */
export function RunnersScreen({
  runners,
  builds,
  selected,
  lowerSelected = -1,
  width,
  now,
}: {
  runners: Runner[]
  builds: Build[]
  selected: number
  /** Selected toolchain check while the cursor is in the lower pane, else -1 */
  lowerSelected?: number
  width: number
  now: number
}) {
  const online = runners.filter((r) => r.online).length
  const columns: Column<Runner>[] = [
    { header: "Name", text: (r) => r.id },
    { header: "Host", text: runnerHostShort },
    {
      header: "Can build",
      // An unreachable runner's tools are unknown: a dash, not a guess.
      text: (r) =>
        r.online
          ? canBuild(r, new Date(now))
              .map((b) => `▌${b.framework}`)
              .join(" ")
          : "—",
      render: (r) =>
        !r.online ? (
          <text fg={color.faint}>—</text>
        ) : (
          <box flexDirection="row" gap={1}>
            {canBuild(r, new Date(now)).map((b) => (
              <Framework key={b.framework} fw={b.framework} muted={b.muted} />
            ))}
          </box>
        ),
    },
    {
      header: "State",
      align: "right",

      text: (r) => `x ${runnerState(r, builds).label}`,
      render: (r) => <Status {...runnerState(r, builds)} />,
    },
  ]
  const r = runners[selected]
  const checks = r ? frameworkChecks(r, new Date(now)) : []
  return (
    <>
      <Pane title={`Runners (${online} of ${runners.length} online)`} focused zone={0}>
        <Table columns={columns} rows={runners} selected={selected} width={width} nameColumn={0} gap={1} />
      </Pane>
      {r ? (
        <Pane title={`${r.id} · toolchain by framework`} zone={1}>
          {r.online ? (
            checks.map((ch, i) => (
              <box
                key={ch.framework}
                flexDirection="row"
                backgroundColor={i === lowerSelected ? color.line : undefined}
              >
                <box width={11} flexShrink={0}>
                  <Framework fw={ch.framework} />
                </box>
                <box flexDirection="row" gap={1} flexShrink={1}>
                  <Status state={ch.ok ? "ok" : "failed"} label={ch.label} glyph={ch.ok ? undefined : "×"} />
                  {ch.note ? <text fg={ch.warn ? color.warn : color.faint}>{ch.note}</text> : null}
                </box>
              </box>
            ))
          ) : (
            <text
              fg={color.muted}
            >{`Can't reach ${r.host ?? r.id} over ssh. Check the host is awake, then press c.`}</text>
          )}
        </Pane>
      ) : null}
    </>
  )
}

export const runnersHints = [
  ["↑↓", "Move"],
  ["a", "Add ssh host"],
  ["c", "Check toolchain"],
  ["w", "Wipe cache"],
  ["x", "Remove"],
  ["tab", "Switch"],
  ["shift+/", "Keys"],
] as const
