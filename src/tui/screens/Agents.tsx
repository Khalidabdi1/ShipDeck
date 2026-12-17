import type { Agent, AgentAction, Approval, Permission } from "../../core/model"
import { Actor, type Column, Notice, Pane, Status, Table } from "../components"
import { ellipsize } from "../format"
import { color } from "../theme"

const permissionColumns = [
  [
    ["read", "Read builds, logs, devices"],
    ["publishPreview", "Publish to preview / staging"],
    ["publishProduction", "Publish to production"],
  ],
  [
    ["build", "Start and retry builds"],
    ["submit", "Submit to the stores"],
    ["credentials", "Read or export credentials"],
  ],
] as const satisfies readonly (readonly (readonly [AgentAction, string])[])[]

const permissionLabels = { always: "always", ask: "asks you", never: "never" }
const permissionStates = { always: "ok", ask: "queued", never: "failed" } as const

function agentState(agent: Agent) {
  if (agent.paused) return { state: "queued", label: "paused" } as const
  return agent.working
    ? ({ state: "running", label: "working" } as const)
    : ({ state: "queued", label: "idle" } as const)
}

/** Permission rows in cursor order: down the left column, then the right. */
export const permissionOrder = permissionColumns.flat().map(([action]) => action)

/** The label a permission row shows, for messages about it. */
export const permissionLabel = (action: AgentAction) =>
  permissionColumns.flat().find(([key]) => key === action)?.[1] ?? action

function PermissionRow({
  permission,
  label,
  width,
  selected = false,
}: {
  permission: Permission
  label: string
  width: number
  selected?: boolean
}) {
  const note = permissionLabels[permission]
  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      height={1}
      flexShrink={0}
      backgroundColor={selected ? color.line : undefined}
    >
      <Status
        state={permissionStates[permission]}
        glyph={permission === "never" ? "×" : undefined}
        label={ellipsize(label, width - note.length - 3)}
      />
      <text fg={color.faint}>{note}</text>
    </box>
  )
}

export const approvalHints = [
  ["y", "Approve"],
  ["n", "Deny"],
  ["enter", "See its session"],
] as const

/** Doop frame 19 · Agents. */
export function AgentsScreen({
  agents,
  approvals,
  selected,
  lowerSelected = -1,
  width,
}: {
  agents: Agent[]
  approvals: Approval[]
  selected: number
  /** Selected permission (see permissionOrder) while the cursor is in the lower pane, else -1 */
  lowerSelected?: number
  width: number
}) {
  const agent = agents[selected]
  const approval = approvals.find((entry) => entry.agentId === agent?.id)
  const columns: Column<Agent>[] = [
    {
      header: "Agent",
      width: 18,
      text: (entry) => entry.name,
      render: (entry, _, cells) => <Actor kind={entry.kind} name={ellipsize(entry.name, cells - 2)} />,
    },
    { header: "Connected via", width: 19, text: (entry) => entry.via },
    { header: "Last action", width: Math.max(1, width - 52), text: (entry) => entry.lastAction },
    {
      header: "State",
      width: 9,
      align: "right",
      text: (entry) => agentState(entry).label,
      render: (entry) => <Status {...agentState(entry)} />,
    },
  ]
  const sideBySide = width >= 74
  const permissionWidth = sideBySide ? Math.floor((width - 2) / 2) : width
  return (
    <>
      <Pane title={`Agents (${agents.length})`} focused zone={0}>
        <Table columns={columns} rows={agents} width={width} selected={selected} cursorWidth={3} gap={1} />
      </Pane>
      {agent && (
        <Pane title={`${agent.name} · what it may do`} zone={1}>
          <box flexDirection={sideBySide ? "row" : "column"} gap={sideBySide ? 2 : 0} flexShrink={0}>
            {permissionColumns.map((column) => (
              <box key={column[0][0]} width={permissionWidth} flexDirection="column" flexShrink={0}>
                {column.map(([action, label]) => (
                  <PermissionRow
                    key={action}
                    permission={agent.permissions[action]}
                    label={label}
                    width={permissionWidth}
                    selected={permissionOrder[lowerSelected] === action}
                  />
                ))}
              </box>
            ))}
          </box>
          {approval && (
            <>
              <box height={1} flexShrink={0} />
              <Notice
                tone="info"
                title={`${agent.name} wants to ${approval.summary}`}
                body={`Reason it gave: “${approval.reason}”`}
                actions={approvalHints}
                actionGap={1}
              />
            </>
          )}
        </Pane>
      )}
    </>
  )
}

export const agentsHints = [
  ["a", "Add agent"],
  ["e", "Edit permissions"],
  ["p", "Pause"],
  ["x", "Revoke token"],
  ["shift+/", "Keys"],
] as const
