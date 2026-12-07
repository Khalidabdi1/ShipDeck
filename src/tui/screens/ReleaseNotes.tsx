import type { Commit } from "../../core/releasenotes"
import { STORE_LIMITS, storeLength } from "../../core/releasenotes"
import { Pane } from "../components"
import { color } from "../theme"

export interface ReleaseNotesProps {
  version: string
  /** The tag the commits are counted from, e.g. "v2.3.2" */
  since?: string
  commits: Commit[]
  picked: ReadonlySet<string>
  selected: number
  /** The store text: generated from the picked commits, or edited with e */
  text: string
  language: string
  width: number
}

/** Doop frame 16 · Release notes from git. */
export function ReleaseNotesScreen({
  version,
  since,
  commits,
  picked,
  selected,
  text,
  language,
  width,
}: ReleaseNotesProps) {
  const used = storeLength(text)
  const over = used > STORE_LIMITS.play
  const count = `${used} / ${STORE_LIMITS.play}`
  const full = `Play “What's new” limit ${STORE_LIMITS.play} · TestFlight “What to Test” limit ${STORE_LIMITS.testflight}`
  const short = `Play limit ${STORE_LIMITS.play} · TestFlight ${STORE_LIMITS.testflight}`
  const limits = full.length + count.length + 3 <= width ? full : short
  return (
    <>
      <Pane title={`What's new · ${version}`} focused>
        <text fg={color.muted}>
          <span fg={color.ink}>{`${commits.length} commit${commits.length === 1 ? "" : "s"}`}</span>
          {` ${since ? `since ${since}` : "so far"}. Fixes and features are picked; chores are left out.`}
        </text>
        {commits.map((c, i) => {
          const on = picked.has(c.sha)
          const sel = i === selected
          return (
            <box key={c.sha} flexDirection="row" flexShrink={0}>
              <text fg={color.accent} width={2}>
                {sel ? "❯" : ""}
              </text>
              <text fg={on ? color.accent : color.faint} width={4}>
                {on ? "[x]" : "[ ]"}
              </text>
              <text fg={color.faint} width={9}>
                {c.type === "other" ? "" : c.type}
              </text>
              <text fg={sel ? color.ink : on ? color.muted : color.faint} wrapMode="none">
                {c.text}
              </text>
            </box>
          )
        })}
      </Pane>
      <Pane title={`Store text · ${language}`}>
        {text ? (
          text.split("\n").map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines of one text block
            <text key={i} fg={color.ink} flexShrink={0}>
              {line}
            </text>
          ))
        ) : (
          <text fg={color.faint}>Nothing picked yet. Press space on a commit to include it.</text>
        )}
        <box height={1} />
        <box flexDirection="row" justifyContent="space-between" width={width}>
          <text fg={color.faint}>{limits}</text>
          <text fg={over ? color.err : color.ok}>{count}</text>
        </box>
      </Pane>
    </>
  )
}

export const releaseNotesHints = [
  ["space", "Include"],
  ["e", "Edit text"],
  ["l", "Language"],
  ["enter", "Submit with notes"],
  ["esc", "Back"],
] as const
