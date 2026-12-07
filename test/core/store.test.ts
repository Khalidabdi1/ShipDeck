import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Actor, Agent, Approval, Build, SessionEvent, Update } from "../../src/core/model"
import { openStore } from "../../src/core/store"

const by: Actor = { kind: "agent", name: "builder" }

test("persists builds, logs, updates, and approvals across database opens", () => {
  const root = mkdtempSync(join(tmpdir(), "shipdeck-"))
  const path = join(root, "data", "shipdeck.db")
  try {
    const initial: Omit<Build, "id"> = {
      os: "ios",
      profile: "preview",
      version: "1.0.0",
      buildNumber: 9,
      runner: "local",
      by,
      sessionId: "session",
      commit: "abc123",
      branch: "main",
      createdAt: 1,
      state: "running",
      progress: 40,
      steps: [{ name: "Compile", state: "running" }],
      cache: { hits: 2, total: 5, savedMs: 1700 },
    }
    const update: Update = {
      id: "update-1",
      channel: "preview",
      message: "Fix app startup",
      runtimeVersion: "1.0.0",
      platforms: ["ios", "android"],
      by,
      createdAt: 2,
      devices: 0,
      rolloutPercent: 25,
      fingerprint: "hash",
    }
    const approval: Approval = {
      id: "approval",
      agentId: "builder",
      action: "publishProduction",
      summary: "Publish",
      reason: "Production",
      createdAt: 3,
      sessionId: "session",
    }
    const store = openStore(path)
    try {
      expect(store.insertBuild(initial)).toEqual({ id: 1, ...initial })
      expect(store.insertBuild({ ...initial, createdAt: 2 }).id).toBe(2)
      expect(store.listBuilds(1).map(({ id }) => id)).toEqual([2])
      const triage = {
        summary: "Compile failure",
        title: "Missing package",
        cause: "Package missing",
        fix: "Restore package",
        logLine: 2,
      }
      expect(store.updateBuild(1, { state: "failed", progress: undefined, triage })).toMatchObject({
        state: "failed",
        triage,
      })
      expect(store.updateBuild(100, { state: "ok" })).toBeUndefined()
      expect(store.appendLog(1, "out", "Compiling")).toMatchObject({ n: 1, stream: "out", text: "Compiling" })
      expect(store.appendLog(1, "err", "Can't find dependency")).toMatchObject({ n: 2, stream: "err" })
      expect(store.appendLog(2, "step", "Compiling again")).toMatchObject({ n: 1, stream: "step" })
      expect(store.insertUpdate(update)).toEqual(update)
      store.recordFetch(update.id, "device-a", 10)
      store.recordFetch(update.id, "device-a", 11)
      store.recordFetch(update.id, "device-b", 12)
      expect(store.updateDeviceCount(update.id)).toBe(2)
      expect(store.updateUpdate(update.id, { rolloutPercent: 50 })?.devices).toBe(2)
      expect(store.insertApproval(approval)).toEqual(approval)
      store.updateApproval(approval.id, { reason: "Release review" })
    } finally {
      store.close()
    }

    const reopened = openStore(path)
    try {
      const build = reopened.listBuilds().find(({ id }) => id === 1)
      expect(build).not.toHaveProperty("progress")
      expect(build).toMatchObject({ state: "failed", steps: initial.steps, cache: initial.cache, by })
      expect(reopened.readLog(1).map(({ n }) => n)).toEqual([1, 2])
      expect(reopened.readLog(1, { from: 2, limit: 1 })).toEqual(reopened.tailLog(1, 1))
      expect(reopened.readLog(1, { from: 2, limit: 1 })[0]?.text).toBe("Can't find dependency")
      expect(reopened.readLog(1, { limit: 0 })).toEqual([])
      expect(reopened.listUpdates()).toEqual([{ ...update, devices: 2, rolloutPercent: 50 }])
      expect(reopened.listApprovals()).toEqual([{ ...approval, reason: "Release review" }])
      expect(reopened.insertBuild(initial).id).toBe(3)
    } finally {
      reopened.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("round-trips submissions, channels, agents, sessions and events", () => {
  const store = openStore(":memory:")
  try {
    store.insertSubmission({
      buildId: 2,
      store: "play",
      track: "alpha",
      label: "Preview",
      state: "queued",
      createdAt: 1,
      by,
    })
    store.updateSubmission(1, { state: "ok" })
    expect(store.listSubmissions()[0]).toMatchObject({ id: 1, state: "ok", by })
    store.insertChannel({ name: "preview", branch: "main", runtimeVersion: "1", rolloutPercent: 100 })
    store.updateChannel("preview", { updateId: "update-test" })
    expect(store.listChannels()[0]?.updateId).toBe("update-test")
    const agent: Agent = {
      id: "builder",
      kind: "agent",
      name: "Builder",
      via: "ci",
      lastAction: "build",
      lastActionAt: 1,
      working: true,
      paused: false,
      permissions: {
        read: "always",
        build: "always",
        publishPreview: "ask",
        submit: "ask",
        publishProduction: "never",
        credentials: "never",
      },
    }
    expect(store.insertAgent(agent)).toEqual(agent)
    store.updateAgent(agent.id, { paused: true })
    expect(store.listAgents()).toEqual([{ ...agent, paused: true }])

    const event: SessionEvent = { at: 2, state: "running", tool: "build", text: "Started" }
    const session = { id: "session", agentId: agent.id, startedBy: by, startedAt: 1, task: "Build", events: [event] }
    expect(store.insertSession(session)).toEqual(session)
    const finished: SessionEvent = { at: 3, state: "ok", tool: "build", text: "Finished", note: "Cached" }
    store.appendSessionEvent(session.id, finished)
    expect(store.listSessions()).toEqual([{ ...session, events: [event, finished] }])
    expect(store.updateSession(session.id, { task: "Build app", events: [finished] })).toEqual({
      ...session,
      task: "Build app",
      events: [finished],
    })
    expect(store.listSessions()[0]?.events).toEqual([finished])
  } finally {
    store.close()
  }
})
