import type { BlockedPublish } from "../../core/model"
import { type KeyHintPair, Notice, Pane, Status } from "../components"
import { duration, ellipsize } from "../format"
import { color } from "../theme"

const changeStyle = {
  added: { mark: "+", fg: color.ok },
  modified: { mark: "~", fg: color.warn },
  removed: { mark: "-", fg: color.err },
} as const

/** Doop frame 14 · Native compatibility blocked a publish. */
export function PublishBlockedScreen({ publish, width }: { publish: BlockedPublish; width: number }) {
  const { channel, runtimeVersion, baselineBuildNumber, baselineFingerprint, currentFingerprint, alternate } = publish
  const actions: KeyHintPair[] = [["n", `New build as ${publish.nextVersion}`]]
  if (alternate) actions.push(["s", `Publish to ${alternate.name} (${alternate.runtimeVersion})`])
  actions.push(["!", "Force anyway"])
  const changeWidth = Math.min(33, Math.floor(width / 2))
  return (
    <>
      <Pane title={`Publish update → ${channel}`} focused>
        {publish.steps.map(({ name, state, durationMs, note }) => {
          const time = note ?? (durationMs === undefined ? "" : duration(durationMs))
          return (
            <box key={name} flexDirection="row" justifyContent="space-between" gap={1} flexShrink={0}>
              <Status
                state={state}
                glyph={state === "failed" ? "×" : undefined}
                label={ellipsize(name, width - time.length - 3)}
              />
              <text fg={color.muted} flexShrink={0}>
                {time}
              </text>
            </box>
          )
        })}
        <box height={1} flexShrink={0} />
        <Notice
          tone="error"
          title="This update needs a new build, not OTA"
          body={`Native code changed since build ${baselineBuildNumber}. Phones on ${runtimeVersion} would load JS that calls a module they don't have, and crash.`}
          actions={actions}
        />
      </Pane>
      <Pane title={`What changed natively · since build ${baselineBuildNumber}`}>
        <text fg={color.muted} flexShrink={0} wrapMode="word">
          {"fingerprint "}
          <span fg={color.ink}>{`${baselineFingerprint.slice(0, 6)}…`}</span>
          {` (${runtimeVersion} builds) → `}
          <span fg={color.err}>{`${currentFingerprint.slice(0, 6)}…`}</span>
          {" (this commit)"}
        </text>
        <box height={1} flexShrink={0} />
        {publish.changes.map(({ kind, label, detail }) => (
          <box key={label} flexDirection="row" flexShrink={0}>
            <text width={changeWidth} fg={changeStyle[kind].fg} wrapMode="none" flexShrink={0}>
              {ellipsize(`${changeStyle[kind].mark} ${label}`, changeWidth - 1)}
            </text>
            <text fg={color.faint} wrapMode="word">
              {detail}
            </text>
          </box>
        ))}
      </Pane>
    </>
  )
}

export const publishBlockedHints = [
  ["n", "New build"],
  ["d", "Full fingerprint diff"],
  ["esc", "Cancel publish"],
] as const
