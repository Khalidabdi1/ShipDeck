import type { Credential, Submission } from "../../core/model"
import { type Column, Pane, Platform, Status, Table } from "../components"
import { age, ellipsize } from "../format"
import { color } from "../theme"
import { credentialStatus } from "./Credentials"

export function activeSubmissionCount(submissions: Submission[]): number {
  return submissions.filter(({ state }) => state === "running" || state === "queued").length
}

/** Doop frame 04 · Submit. */
export function SubmitScreen({
  submissions,
  accounts,
  selected,
  lowerSelected = -1,
  width,
  now,
}: {
  submissions: Submission[]
  accounts: Credential[]
  selected: number
  /** Selected store account while the cursor is in the lower pane, else -1 */
  lowerSelected?: number
  width: number
  now: number
}) {
  const columns: Column<Submission>[] = [
    {
      header: "Build",
      width: 5,
      text: (s) => `#${s.buildId}`,
      render: (s, _, cells) => <text fg={color.muted}>{ellipsize(`#${s.buildId}`, cells)}</text>,
    },
    {
      header: "Destination",
      text: (s) =>
        `${s.store === "play" ? "Google Play" : "App Store Connect"} · ${s.track}${s.rolloutPercent === undefined ? "" : ` ${s.rolloutPercent}%`}`,
    },
    {
      header: "Status",
      width: 16,
      text: (s) => `x ${s.label}`,
      render: (s, _, cells) => (
        <Status state={s.state} label={ellipsize(s.label, cells - 2)} glyph={s.state === "failed" ? "×" : undefined} />
      ),
    },
    {
      header: "Started",
      width: 9,
      align: "right",
      text: (s) => `${age(s.createdAt, now)} ago`,
      render: (s, _, cells) => <text fg={color.muted}>{ellipsize(`${age(s.createdAt, now)} ago`, cells)}</text>,
    },
  ]
  const accountColumns: Column<Credential>[] = [
    { header: "", width: 5, text: (c) => c.os, render: (c) => <Platform os={c.os} muted /> },
    { header: "", text: (c) => c.name },
    {
      header: "",
      width: 16,
      text: (c) => `x ${credentialStatus[c.state].label}`,
      render: (c) => <Status {...credentialStatus[c.state]} />,
    },
    { header: "", width: 9, align: "right", text: (c) => c.detail },
  ]

  return (
    <>
      <Pane title={`Submissions (${activeSubmissionCount(submissions)} active)`} focused zone={0}>
        <Table
          columns={columns}
          rows={submissions}
          selected={selected}
          width={width}
          nameColumn={1}
          cursorWidth={3}
          gap={2}
          rowDetail={(s) => s.detail}
        />
      </Pane>
      <Pane title="Store accounts" zone={1}>
        <Table
          columns={accountColumns}
          rows={accounts}
          selected={lowerSelected}
          width={width}
          showHeader={false}
          cursorWidth={3}
          gap={2}
        />
      </Pane>
    </>
  )
}

export const submitHints = [
  ["↑↓", "Move"],
  ["n", "Submit a build"],
  ["t", "Track"],
  ["%", "Rollout"],
  ["enter", "Details"],
  ["tab", "Switch"],
  ["shift+/", "Keys"],
] as const
