import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import type { Actor, Approval } from "../model"
import type { Store } from "../store"

/** Only a persisted decision naming a human can release this invocation. */
export async function waitForApproval(
  store: Store,
  request: Pick<Approval, "agentId" | "action" | "summary" | "reason" | "sessionId">,
  {
    signal,
    checkAccess,
    timeoutMs = 30 * 60_000,
    pollMs = 1000,
  }: {
    signal: AbortSignal
    checkAccess: () => void
    timeoutMs?: number
    pollMs?: number
  },
): Promise<Actor> {
  signal.throwIfAborted()
  checkAccess()
  const id = randomUUID()
  const createdAt = Date.now()
  const expiresAt = createdAt + timeoutMs
  store.insertApproval({ ...request, id, createdAt, expiresAt })
  try {
    for (;;) {
      signal.throwIfAborted()
      checkAccess()
      const approval = store.getApproval(id)
      if (approval?.status === "denied") throw new ApprovalError("Human approval was denied.")
      if (approval?.status === "approved" && approval.approvedBy) {
        return { kind: "human", name: approval.approvedBy }
      }
      const remaining = expiresAt - Date.now()
      if (!approval || remaining <= 0 || approval.status === "expired") {
        throw new ApprovalError("Human approval expired.")
      }
      await delay(Math.min(remaining, pollMs), undefined, { signal })
    }
  } finally {
    store.expireApproval(id)
  }
}

export class ApprovalError extends Error {}
