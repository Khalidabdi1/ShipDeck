import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { addAgent } from "../src/core/agents/tokens"
import { openStore } from "../src/core/store"
import { fileKeyStore, openVault } from "../src/core/vault"

const cli = resolve("src/cli/mcp.ts")
const mcp = resolve("src/core/agents/mcp.ts")
const storeModule = resolve("src/core/store.ts")
const updates = resolve("src/core/updates/workflow.ts")
const rootForE2e = process.env.SHIPDECK_MCP_E2E_ROOT

type Reply = {
  id: number
  result?: {
    protocolVersion?: string
    tools?: { name: string }[]
    isError?: boolean
    content?: { type: "text"; text: string }[]
  }
  error?: { code: number; message: string }
}

function connect(root: string, data: string, token: string, script: string) {
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: root,
    env: { ...process.env, SHIPDECK_HOME: data, SHIPDECK_AGENT_TOKEN: token },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 15_000,
  })
  const errors = new Response(child.stderr).text()
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  const send = (method: string, id?: number, params?: object) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, id, params })}\n`)
    child.stdin.flush()
  }
  return {
    child,
    send,
    async read(): Promise<Reply> {
      while (!buffer.includes("\n")) {
        const { value, done } = await reader.read()
        if (done) throw new Error(`MCP subprocess exited: ${await errors}`)
        buffer += decoder.decode(value, { stream: true })
      }
      const at = buffer.indexOf("\n")
      const reply: Reply = JSON.parse(buffer.slice(0, at))
      buffer = buffer.slice(at + 1)
      return reply
    },
    async initialize() {
      send("initialize", 1, {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      })
      expect((await this.read()).result?.protocolVersion).toBe("2025-06-18")
      send("notifications/initialized")
    },
    async close() {
      child.stdin.end()
      expect(await child.exited).toBe(0)
      expect(await errors).toBe("")
    },
  }
}

async function projectFixture(dir: string) {
  await Bun.write(join(dir, "package.json"), JSON.stringify({ name: "mcp-fixture", dependencies: { expo: "^54.0.0" } }))
  await Bun.write(
    join(dir, "app.json"),
    JSON.stringify({ expo: { name: "MCP Fixture", android: { package: "test.example.shipdeck" } } }),
  )
  await Bun.write(
    join(dir, "shipdeck.json"),
    JSON.stringify({ profiles: { production: { distribution: "store", channel: "stable" } }, runners: [] }),
  )
}

async function verifyStatus(root: string) {
  const data = mkdtempSync(join(tmpdir(), "shipdeck-mcp-cli-"))
  const store = openStore(join(data, "shipdeck.db"))
  const token = addAgent(store, "reader")
  const rpc = connect(
    root,
    data,
    token,
    `import { mcpCommand } from ${JSON.stringify(cli)}; process.exitCode = await mcpCommand([])`,
  )
  try {
    await rpc.initialize()
    rpc.send("tools/list", 2)
    const list = (await rpc.read()).result?.tools?.map(({ name }) => name)
    expect(list).toEqual([
      "list_builds",
      "get_build",
      "start_build",
      "cancel_build",
      "list_updates",
      "publish_update",
      "rollout_update",
      "list_submissions",
      "submit_build",
      "get_release_notes",
      "project_status",
    ])
    rpc.send("tools/call", 3, { name: "project_status" })
    const reply = await rpc.read()
    expect(reply.id).toBe(3)
    expect(reply.result?.isError).toBe(false)
    const status = JSON.parse(reply.result?.content?.[0]?.text ?? "{}")
    expect(status.project.name).toBeTruthy()
    expect(status.project.root).toBe(realpathSync(root))
    for (const key of ["env", "config", "credentials", "storeAccounts", "agents", "sessions"]) {
      expect(status).not.toHaveProperty(key)
    }
    await rpc.close()
  } finally {
    rpc.child.kill()
    await rpc.child.exited
    store.close()
    rmSync(data, { recursive: true, force: true })
  }
}

test("MCP CLI handles initialize, tool discovery and project status over stdio", async () => {
  const root = mkdtempSync(join(tmpdir(), "shipdeck-mcp-project-"))
  try {
    await projectFixture(root)
    await verifyStatus(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}, 15_000)

test.skipIf(!rootForE2e)(
  "MCP stdio against the real h57 Expo app",
  async () => {
    if (!rootForE2e || !existsSync(join(rootForE2e, "shipdeck.json")))
      throw new Error("Expected a configured Expo project")
    await verifyStatus(rootForE2e)
  },
  15_000,
)

test("submit_build waits across SQLite connections, then passes the human approver to the submission", async () => {
  const root = mkdtempSync(join(tmpdir(), "shipdeck-mcp-submit-"))
  const data = join(root, "state")
  const store = openStore(join(data, "shipdeck.db"))
  try {
    await projectFixture(root)
    const vaultPath = join(data, "vault")
    await openVault(vaultPath, fileKeyStore(vaultPath))
    const artifact = join(root, "build.aab")
    await Bun.write(artifact, "fake artifact")
    const build = store.insertBuild({
      os: "android",
      profile: "production",
      version: "1",
      buildNumber: 1,
      state: "ok",
      runner: "local",
      by: { kind: "human", name: "operator" },
      projectRoot: realpathSync(root),
      commit: "",
      branch: "",
      createdAt: Date.now(),
      steps: [],
      artifact,
    })
    const token = addAgent(store, "releaser", { submit: "ask", publishProduction: "ask" })
    const agent = store.listAgents()[0]
    if (!agent) throw new Error("Missing test agent")
    // Even permissive data from a prior version must still go through approval.
    store.updateAgent(agent.id, {
      permissions: { ...agent.permissions, submit: "always", publishProduction: "always" },
    })
    const rpc = connect(
      root,
      data,
      token,
      `
      import { createInterface } from "node:readline";
      import { serveMcp } from ${JSON.stringify(mcp)};
      import { openStore } from ${JSON.stringify(storeModule)};
      import { openUpdateStore } from ${JSON.stringify(updates)};
      const root = process.cwd();
      const store = openStore();
      const updateStore = openUpdateStore(root);
      const token = process.env.SHIPDECK_AGENT_TOKEN;
      delete process.env.SHIPDECK_AGENT_TOKEN;
      try {
        await serveMcp(createInterface({ input: process.stdin }), line => console.log(line), {
          root, store, updateStore, token,
          submit: async ({ build, approvedBy, track, target }) => store.insertSubmission({
            buildId: build.id, by: approvedBy, track, store: target, state: "ok", label: "fake upload", createdAt: Date.now(),
          }),
        });
      } finally {
        updateStore.close();
        store.close();
      }
    `,
    )
    try {
      await rpc.initialize()
      rpc.send("tools/call", 2, { name: "submit_build", arguments: { id: build.id } })
      const getPending = (action: string) => store.listApprovals().find((row) => row.action === action && !row.status)
      for (let i = 0; i < 100 && !getPending("submit"); i++) await Bun.sleep(10)
      const approval = getPending("submit")
      expect(approval?.summary).toBe(`Submit android build #${build.id} to internal`)
      expect(store.listSubmissions()).toEqual([])
      rpc.send("ping", 3)
      expect((await rpc.read()).id).toBe(3)
      expect(store.resolveApproval(approval?.id ?? "", "approved", { kind: "human", name: "operator" })).toBe(true)
      const reply = await rpc.read()
      expect(reply.id).toBe(2)
      expect(reply.result?.isError).toBe(false)
      expect(store.listSubmissions()[0]?.by).toEqual({ kind: "human", name: "operator" })
      expect(store.listSessions()[0]?.events.map(({ state }) => state)).toEqual([
        "queued",
        "waiting",
        "ok",
        "running",
        "ok",
      ])

      rpc.send("tools/call", 4, { name: "publish_update", arguments: { channel: "stable", message: "release" } })
      for (let i = 0; i < 100 && !getPending("publishProduction"); i++) await Bun.sleep(10)
      const publish = getPending("publishProduction")
      expect(publish?.summary).toBe("Publish update to stable")
      rpc.send("ping", 5)
      expect((await rpc.read()).id).toBe(5)
      expect(store.resolveApproval(publish?.id ?? "", "denied", { kind: "human", name: "operator" })).toBe(true)
      const rejected = await rpc.read()
      expect(rejected.id).toBe(4)
      expect(rejected.result?.content?.[0]?.text).toContain("denied")
      expect(rejected.result?.isError).toBe(true)
      await rpc.close()
    } finally {
      rpc.child.kill()
      await rpc.child.exited
    }
  } finally {
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 15_000)

test("the CLI refuses store submits and production publishes to an agent token", async () => {
  const { refuseAgent } = await import("../src/cli/agentGuard")
  expect(() => refuseAgent("Store submission", { SHIPDECK_AGENT_TOKEN: "sdk_x" })).toThrow("shipdeck mcp")
  expect(() => refuseAgent("Store submission", {})).not.toThrow()
})
