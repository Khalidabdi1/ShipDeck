import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import type { Agent } from "../model"
import type { Store } from "../store"
import { scopedPermissions } from "./permissions"

const digest = (token: string) => createHash("sha256").update(token).digest()

/** The plaintext leaves this function once. The agent row and hash are committed together. */
export function addAgent(store: Store, name: string, permissions?: Partial<Agent["permissions"]>): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name)) throw new Error("Invalid agent name.")
  const token = `sdk_${randomBytes(32).toString("base64url")}`
  store.transaction(() => {
    if (store.listAgents().some((agent) => agent.name === name)) throw new Error("An agent already uses that name.")
    const id = randomUUID()
    store.insertAgent({
      id,
      name,
      kind: "agent",
      via: "mcp",
      lastAction: "Token issued",
      lastActionAt: Date.now(),
      working: false,
      paused: false,
      permissions: scopedPermissions(permissions),
    })
    store.putAgentToken(id, digest(token).toString("hex"))
  })
  return token
}

export function revokeAgent(store: Store, name: string): boolean {
  return store.transaction(() => {
    const agent = store.listAgents().find((agent) => agent.name === name && agent.via === "mcp")
    if (!agent || !store.removeAgentToken(agent.id)) return false
    store.updateAgent(agent.id, { paused: true, working: false, lastAction: "Token revoked", lastActionAt: Date.now() })
    return true
  })
}

/** Compare fixed-size digests and scan all active hashes before returning a match. */
export function authenticateAgent(store: Store, token: string | undefined): Agent | undefined {
  if (!token || !/^sdk_[A-Za-z0-9_-]{43}$/.test(token)) return
  const candidate = digest(token)
  let id: string | undefined
  for (const { agentId, hash } of store.listAgentTokens()) {
    const expected = Buffer.from(hash, "hex")
    if (expected.length === candidate.length && timingSafeEqual(expected, candidate)) id = agentId
  }
  return id ? store.getAgent(id) : undefined
}
