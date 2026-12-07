import { TextAttributes } from "@opentui/core"
import type { Build, LogLine } from "../../core/model"
import { Notice, Pane, Platform, Status } from "../components"
import { duration, versionLabel } from "../format"
import { color } from "../theme"

const fmt = (n: number) => n.toLocaleString("en-US")

/** A log line with its number; the line the triage points at gets a red wash (Doop .hl). */
function NumberedLine({ line, hit, width }: { line: LogLine; hit: boolean; width: number }) {
  const isErr = hit || /^e: |^error:/i.test(line.text)
  const num = String(line.n ?? "").padStart(5)
  const body = `${num}  ${line.text}`
  return (
    <text fg={isErr ? color.err : color.muted} bg={hit ? color.errWash : undefined} wrapMode="none" flexShrink={0}>
      <span fg={color.faint}>{num}</span>
      {`  ${line.text}`}
      {hit ? " ".repeat(Math.max(0, width - body.length)) : ""}
    </text>
  )
}

/** Doop frame 12 · Build failed — error triage. */
export function BuildFailedScreen({
  build,
  log,
  width,
  highlighted,
}: {
  build: Build
  log: LogLine[]
  width: number
  highlighted?: number
}) {
  const t = build.triage
  const lineNumber = highlighted === undefined ? t?.logLine : log[highlighted]?.n
  const start = highlighted === undefined ? 0 : Math.max(0, highlighted - 2)
  const displayed = highlighted === undefined ? log : log.slice(start, highlighted + 3)
  const took = build.finishedAt ? duration(build.finishedAt - build.createdAt) : ""
  const actions = [
    ...(t?.autoFix ? [["f", t.autoFix.label] as const] : []),
    ["r", "Retry as is"] as const,
    ["y", "Copy error"] as const,
  ]
  return (
    <>
      <Pane title={`Build #${build.id} · failed`} focused>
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
          <text fg={color.muted}>{`${build.runner} · failed after ${took}`}</text>
        </box>
        <box height={1} />
        <box flexDirection="row" gap={3}>
          {build.steps.map((s) => (
            <Status key={s.name} state={s.state} label={s.name} />
          ))}
        </box>
        <box height={1} />
        {t ? (
          <Notice tone="error" title={t.title} body={t.cause} actions={actions} />
        ) : (
          <Notice tone="error" title="Build failed" body="No known cause matched this log. Open the full log with l." />
        )}
      </Pane>
      <Pane title={lineNumber ? `Log · line ${fmt(lineNumber)} of ${fmt(t?.logTotal ?? log.length)}` : "Log"} grow>
        <box flexDirection="column" overflow="hidden">
          {displayed.map((line, i) => (
            <NumberedLine
              key={line.n ?? i}
              line={line}
              hit={
                highlighted === undefined
                  ? lineNumber !== undefined && line.n === lineNumber
                  : start + i === highlighted
              }
              width={width}
            />
          ))}
        </box>
      </Pane>
    </>
  )
}

/** The newest passing build for the same platform, for "Diff vs #41". `builds` is newest first. */
export function lastGoodBuild(build: Build, builds: Build[]): Build | undefined {
  return builds.find((b) => b.id !== build.id && b.os === build.os && b.state === "ok")
}

export function buildFailedHints(lastGood?: Build): readonly (readonly [string, string])[] {
  return [
    ["f", "Apply fix"],
    ["l", "Full log"],
    ["n/N", "Next / prev error"],
    ...(lastGood ? [["d", `Diff vs #${lastGood.id}`] as const] : []),
    ["esc", "Back"],
  ]
}
