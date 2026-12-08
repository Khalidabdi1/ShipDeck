import type { Agent, AgentAction, Permission } from "../model"

const readOnly: Agent["permissions"] = {
  read: "always",
  publishPreview: "never",
  publishProduction: "never",
  build: "never",
  submit: "never",
  credentials: "never",
}

export const permissionPresets = {
  "read-only": readOnly,
  build: { ...readOnly, build: "always" },
  preview: { ...readOnly, build: "always", publishPreview: "always" },
  release: { ...readOnly, build: "always", publishPreview: "always", submit: "ask", publishProduction: "ask" },
} satisfies Record<string, Agent["permissions"]>

/** Keep the same ceilings as the Agents screen, including when reading old or hand-edited rows. */
export function agentPermission(action: AgentAction, value: unknown): Permission {
  if (action === "credentials") return "never"
  if (value === "always") return action === "submit" || action === "publishProduction" ? "ask" : "always"
  return value === "ask" ? "ask" : "never"
}

export function scopedPermissions(overrides: Partial<Agent["permissions"]> = {}): Agent["permissions"] {
  const permissions = { ...readOnly, ...overrides }
  for (const action of Object.keys(readOnly) as AgentAction[]) {
    permissions[action] = agentPermission(action, permissions[action])
  }
  return permissions
}
