import { expect, test } from "bun:test"
import { waitForApproval } from "../../../src/core/agents/approvals"
import { agentPermission, permissionPresets } from "../../../src/core/agents/permissions"
import { addAgent, authenticateAgent, revokeAgent } from "../../../src/core/agents/tokens"
import { openStore } from "../../../src/core/store"

test("stores only the token digest, scopes permissions, and revokes existing credentials", () => {
  const store = openStore(":memory:")
  try {
    const token = addAgent(store, "builder", { ...permissionPresets.release, submit: "always", credentials: "always" })
    expect(token).toMatch(/^sdk_[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(token.slice(4), "base64url").length).toBe(32)
    expect(store.listAgentTokens()[0]?.hash).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(store.listAgents())).not.toContain(token)
    expect(authenticateAgent(store, token)?.permissions).toMatchObject({ submit: "ask", credentials: "never" })
    expect(agentPermission("publishProduction", "always")).toBe("ask")
    expect(authenticateAgent(store, token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))).toBeUndefined()
    expect(() => addAgent(store, "builder")).toThrow("already")
    expect(revokeAgent(store, "builder")).toBe(true)
    expect(authenticateAgent(store, token)).toBeUndefined()
    expect(store.listAgentTokens()).toEqual([])
  } finally {
    store.close()
  }
})

test("approval can be denied once and expired requests cannot be approved", async () => {
  const store = openStore(":memory:")
  const by = { kind: "human", name: "operator" } as const
  const request = { agentId: "a", action: "submit", summary: "Submit build", reason: "submit_build" } as const
  const options = { signal: new AbortController().signal, checkAccess() {}, pollMs: 5, timeoutMs: 100 }
  try {
    const waiting = waitForApproval(store, request, options)
    const id = store.listApprovals()[0]?.id ?? ""
    expect(store.resolveApproval(id, "denied", by)).toBe(true)
    expect(store.resolveApproval(id, "approved", by)).toBe(false)
    await expect(waiting).rejects.toThrow("denied")
    await expect(waitForApproval(store, request, { ...options, timeoutMs: 5 })).rejects.toThrow("expired")
    const expired = store.listApprovals().find(({ status }) => status === "expired")
    expect(expired).toBeDefined()
    expect(store.resolveApproval(expired?.id ?? "", "approved", by)).toBe(false)
  } finally {
    store.close()
  }
})
