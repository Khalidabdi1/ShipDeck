import { TextAttributes } from "@opentui/core"
import type { Agent, AgentSession, Approval, Build, Runner, SessionEvent } from "../../core/model"
import { Actor, type Column, Pane, Status, Table } from "../components"
import { ellipsize } from "../format"
import { color } from "../theme"

export type ApprovalDecision = "approved" | "denied"

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })
const stamp = (at: number) => clock.format(at)

function ProvenanceRow({ label, width, children }: { label: string; width: number; children: React.ReactNode }) {
  return (
    <box flexDirection="row" flexShrink={0}>
      <text width={Math.min(17, Math.floor(width / 3))} fg={color.muted} flexShrink={0}>
        {label}
      </text>
      <box flexDirection="row" flexShrink={1}>
        {children}
      </box>
    </box>
  )
}

/** Doop frame 20 · Agent session. */
export function AgentSessionScreen({
  agent,
  session,
  build,
  runner,
  approval,
  decision,
  width,
}: {
  agent: Agent
  session?: AgentSession
  build?: Build
  runner?: Runner
  approval?: Approval
  decision?: ApprovalDecision
  width: number
}) {
  const timelineWidth = width
  const columns: Column<SessionEvent>[] = [
    {
      header: "Time",
      width: 5,
      text: (event) => stamp(event.at),
      render: (event) => <text fg={color.faint}>{stamp(event.at)}</text>,
    },
    { header: "State", width: 1, text: () => "", render: (event) => <Status state={event.state} /> },
    {
      header: "Tool",
      width: 12,
      text: (event) => event.tool,
      render: (event, _, cells) => <text fg={color.accent}>{ellipsize(event.tool, cells)}</text>,
    },
    {
      header: "Action",
      width: Math.max(1, timelineWidth - 24),
      text: (event) => event.text,
      render: (event, _, cells) => (
        <text fg={event.state === "waiting" ? color.warn : event.state === "running" ? color.ink : color.muted}>
          {ellipsize(event.text, cells)}
        </text>
      ),
    },
  ]
  if (!session) {
    return (
      <Pane title={`${agent.name} · session`} focused>
        <text fg={color.muted} flexShrink={0}>
          No session recorded.
        </text>
      </Pane>
    )
  }
  const events = decision
    ? session.events.map((event) =>
        event.state === "waiting" && event.tool === approval?.action
          ? {
              ...event,
              state: decision === "approved" ? ("ok" as const) : ("failed" as const),
              text: `${event.text.replace(/ · waiting for you$/, "")} · ${decision}`,
            }
          : event,
      )
    : session.events
  const builtOn = [
    build?.runner,
    runner?.xcode && `Xcode ${runner.xcode}`,
    build?.cache && `cache ${build.cache.hits}/${build.cache.total} hit`,
  ]
    .filter(Boolean)
    .join(" · ")
  const signedWith = build?.provenance?.signingLabel
  const uploadedBy = build?.provenance?.uploadedBy
  return (
    <>
      <Pane title={`${agent.name} · session ${session.id}`} focused>
        <text fg={color.muted} wrapMode="word" flexShrink={0}>
          {`Started ${stamp(session.startedAt)} by `}
          <span fg={color.faint}>{"@ "}</span>
          <span fg={color.ink}>{session.startedBy.name}</span>
          {" · task: "}
          <span fg={color.ink} attributes={TextAttributes.BOLD}>{`“${session.task}”`}</span>
        </text>
        <box height={1} flexShrink={0} />
        <Table columns={columns} rows={events} showHeader={false} cursorWidth={0} width={timelineWidth} gap={2} />
      </Pane>
      {build && (
        <Pane title={`Build #${build.id} · provenance`}>
          <ProvenanceRow label="started by" width={width}>
            <Actor kind={build.by.kind} name={build.by.name} />
            <text fg={color.faint}>
              {" for @ "}
              <span fg={color.ink}>{session.startedBy.name}</span>
              {` · session ${session.id}`}
            </text>
          </ProvenanceRow>
          <ProvenanceRow label="source" width={width}>
            <text
              fg={color.ink}
            >{`${build.commit} on ${build.branch}${build.provenance?.cleanTree === undefined ? "" : build.provenance.cleanTree ? " · clean tree" : " · dirty tree"}`}</text>
          </ProvenanceRow>
          <ProvenanceRow label="built on" width={width}>
            <text fg={color.ink}>{builtOn}</text>
          </ProvenanceRow>
          <ProvenanceRow label="signed with" width={width}>
            <text fg={color.ink}>
              {signedWith ?? "—"}
              {signedWith && <span fg={color.faint}>{" (agent never sees the key)"}</span>}
            </text>
          </ProvenanceRow>
          <ProvenanceRow label="uploaded by" width={width}>
            {uploadedBy ? (
              <Actor kind={uploadedBy.kind} name={uploadedBy.name} />
            ) : (
              <text fg={color.faint}>
                {decision ? `not yet: ${decision}` : approval ? "not yet: waiting for approval" : "not yet"}
              </text>
            )}
          </ProvenanceRow>
        </Pane>
      )}
    </>
  )
}

export const agentSessionHints = [
  ["y", "Approve submit"],
  ["n", "Deny"],
  ["p", "Pause agent"],
  ["t", "Full transcript"],
  ["esc", "Back"],
] as const
