import type { Build, BuildState, Runner } from "../../core/model"
import { type Column, Pane, Progress, Status, Table } from "../components"
import { age } from "../format"
import { color } from "../theme"

export const gb = (bytes: number) => `${(bytes / 1e9).toFixed(bytes >= 100e9 ? 0 : 1)} GB`

export function runnerHost(r: Runner): string {
  const os = r.os === "macos" ? `macOS ${r.osVersion}` : r.osVersion
  if (r.kind === "local")
    return [r.os === "macos" ? "this Mac" : "this machine", os, r.chip].filter(Boolean).join(" · ")
  return `${r.host ?? r.id} · ${os}`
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

/** The toolchain checklist for one runner (Doop frame 08, lower pane). */
export function toolchainChecks(r: Runner): { label: string; state: BuildState; note: string }[] {
  const checks: { label: string; state: BuildState; note: string }[] = []
  const have = (tool: string, version: string | undefined, extra = "") =>
    checks.push(
      version
        ? { label: `${tool} ${version}${extra}`, state: "ok", note: "ok" }
        : { label: tool, state: "failed", note: "missing" },
    )
  have("Node", r.node, r.packageManager ? ` · ${r.packageManager}` : "")
  have("JDK", r.jdk, r.jdkVendor ? ` (${r.jdkVendor})` : "")
  if (r.os === "macos") have("Xcode", r.xcode, r.cocoapods ? ` · CocoaPods ${r.cocoapods}` : "")
  if (r.androidSdk || r.os === "linux") have("Android SDK", r.androidSdk, r.ndk ? ` · NDK ${r.ndk}` : "")
  if (r.cacheBytes !== undefined) {
    const cache = r.os === "linux" ? "Gradle cache" : "Build cache"
    checks.push({ label: `${cache} ${gb(r.cacheBytes)}`, state: "queued", note: r.cacheBytes > 0 ? "warm" : "cold" })
  }
  return checks
}

/** Doop frame 08 · Runners. */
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
    { header: "Name", text: (r) => `${r.id}    ` },
    { header: "Host", text: (r) => runnerHost(r) },
    { header: "Builds", text: runnerPlatforms },
    {
      header: "State",
      align: "right",
      text: (r) => `x ${runnerState(r, builds).label}`,
      render: (r) => <Status {...runnerState(r, builds)} />,
    },
  ]
  const r = runners[selected]
  const checks = r ? toolchainChecks(r) : []
  const half = Math.ceil(checks.length / 2)
  const colWidth = Math.floor((width - 4) / 2)
  return (
    <>
      <Pane title={`Runners (${online} of ${runners.length} online)`} focused zone={0}>
        <Table columns={columns} rows={runners} selected={selected} width={width} nameColumn={0} gap={2} />
      </Pane>
      {r ? (
        <Pane title={`${r.id} · toolchain`} zone={1}>
          {r.online ? (
            <>
              <box flexDirection="row" gap={4}>
                {[checks.slice(0, half), checks.slice(half)].map((col, c) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two fixed columns
                  <box key={c} flexDirection="column" width={colWidth}>
                    {col.map((ch, i) => (
                      <box
                        key={ch.label}
                        flexDirection="row"
                        justifyContent="space-between"
                        backgroundColor={c * half + i === lowerSelected ? color.line : undefined}
                      >
                        <Status state={ch.state} label={ch.label} />
                        <text fg={color.muted}>{ch.note}</text>
                      </box>
                    ))}
                  </box>
                ))}
              </box>
              {r.disk ? (
                <>
                  <box height={1} />
                  <box flexDirection="row" gap={2}>
                    <text fg={color.muted}>disk</text>
                    <Progress percent={(r.disk.usedBytes / r.disk.totalBytes) * 100} width={20} />
                    <text fg={color.muted}>
                      {`${Math.round((r.disk.usedBytes / r.disk.totalBytes) * 100)}% of ${gb(r.disk.totalBytes)}`}
                      {r.lastBuildAt ? ` · last build ${age(r.lastBuildAt, now)} ago` : ""}
                    </text>
                  </box>
                </>
              ) : null}
            </>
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
  ["?", "Keys"],
] as const
