import { TextAttributes } from "@opentui/core"
import type { Build, LogLine } from "../../core/model"
import { Pane, Platform, Progress, Status } from "../components"
import { duration, versionLabel } from "../format"
import { color } from "../theme"

function clock(at: number): string {
  const d = new Date(at)
  return [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map((n) => String(n).padStart(2, "0")).join(":")
}

/** Colours a log line the way frame 02 does: warnings in accent, the newest line in ink. */
function LogRow({ line, last }: { line: LogLine; last: boolean }) {
  const warn = /^(warning|warn):/i.exec(line.text)
  const err = line.stream === "err" || /^error:/i.test(line.text)
  return (
    <text fg={last ? color.ink : err ? color.err : color.muted} wrapMode="none" flexShrink={0}>
      <span fg={color.faint}>{clock(line.at)}</span>{" "}
      {warn ? (
        <>
          <span fg={color.accent}>{warn[0]}</span>
          {line.text.slice(warn[0].length)}
        </>
      ) : (
        line.text
      )}
    </text>
  )
}

/** Doop frame 02 · Build #42 — live log. */
export function BuildLogScreen({
  build,
  log,
  now,
  width,
  logRows = 200,
  full = false,
  following = true,
  interactive = true,
}: {
  build: Build
  log: LogLine[]
  now: number
  /** Inner width of the panes */
  width: number
  /** Most lines kept on screen; the pane shows the newest that fit */
  logRows?: number
  full?: boolean
  following?: boolean
  interactive?: boolean
}) {
  const done = build.steps.filter((s) => s.state === "ok").length
  const total = build.steps.length
  const current = build.steps.find((s) => s.state === "running")
  const elapsed = (build.finishedAt ?? now) - build.createdAt
  const pct = build.state === "ok" ? 100 : (build.progress ?? Math.round((done / Math.max(1, total)) * 100))
  const left = build.state === "running" && pct > 0 ? Math.max(0, (elapsed * (100 - pct)) / pct) : 0
  const half = Math.ceil(build.steps.length / 2)
  const colWidth = Math.floor((width - 3) / 2)
  const tool = current?.name.split(" ")[0] ?? build.steps.at(-1)?.name.split(" ")[0] ?? "build"

  const shown = full ? log : log.slice(-logRows)
  const rows = shown.map((line, i) => {
    // Lines are append-only, so the position in the full log is a stable key.
    const pos = log.length - shown.length + i
    return <LogRow key={line.n ?? pos} line={line} last={i === shown.length - 1 && build.state === "running"} />
  })

  return (
    <>
      <Pane title={`Build #${build.id}`} focused>
        <box flexDirection="row" justifyContent="space-between">
          <box flexDirection="row" gap={1}>
            <Platform os={build.os} />
            <text fg={color.muted}>
              <span fg={color.ink} attributes={TextAttributes.BOLD}>
                {build.profile}
              </span>
              {` · ${versionLabel(build)} · ${build.commit} ${build.branch}`}
            </text>
          </box>
          <text fg={color.muted}>{`${build.runner} · ${duration(elapsed)}`}</text>
        </box>
        <box height={1} />
        <box flexDirection="row" justifyContent="space-between">
          <box flexDirection="row" gap={2}>
            <Progress percent={pct} width={29} />
            <text fg={color.muted}>
              <span fg={color.ink}>{`${pct}%`}</span>
              {`  ${done}/${total}`}
              {left ? `  ~${Math.max(1, Math.round(left / 60_000))}m left` : ""}
            </text>
          </box>
          {build.cache ? (
            <text
              fg={color.ok}
            >{`cache ${build.cache.hits}/${build.cache.total} hit · −${duration(build.cache.savedMs)}`}</text>
          ) : null}
        </box>
        <box height={1} />
        <box flexDirection="row" gap={3}>
          {[build.steps.slice(0, half), build.steps.slice(half)].map((col, c) => (
            <box key={c === 0 ? "left" : "right"} flexDirection="column" width={colWidth}>
              {col.map((step) => {
                const now = step.state === "running"
                const todo = step.state === "queued"
                const right = step.durationMs !== undefined ? duration(step.durationMs) : ""
                return (
                  <box key={step.name} flexDirection="row" justifyContent="space-between">
                    <Status state={step.state} label={step.name} />
                    <text
                      fg={now ? color.accent : todo ? color.faint : color.muted}
                      attributes={now ? TextAttributes.BOLD : 0}
                    >
                      {right + (step.note ? ` · ${step.note}` : "")}
                    </text>
                  </box>
                )
              })}
            </box>
          ))}
        </box>
      </Pane>
      <Pane title={`Log · ${tool}`} grow>
        {full ? (
          <scrollbox
            flexGrow={1}
            focused={interactive}
            stickyScroll={following}
            stickyStart="bottom"
            scrollbarOptions={{ visible: false }}
          >
            {rows}
          </scrollbox>
        ) : (
          <box flexDirection="column" justifyContent="flex-end" flexGrow={1} overflow="hidden">
            {rows}
          </box>
        )}
      </Pane>
    </>
  )
}

export const buildLogHints = [
  ["f", "Follow"],
  ["/", "Search log"],
  ["c", "Cancel"],
  ["o", "Open artifact"],
  ["esc", "Back"],
  ["shift+/", "Keys"],
] as const
