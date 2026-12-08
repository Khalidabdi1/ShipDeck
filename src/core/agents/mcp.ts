import { randomUUID } from "node:crypto"
import { realpathSync } from "node:fs"
import { isAbsolute, relative, sep } from "node:path"
import { z } from "zod"
import pkg from "../../../package.json" with { type: "json" }
import { type RunningBuild, startBuild } from "../build/run"
import { resolveProfile } from "../config"
import { storedAscKey } from "../credentials/accounts"
import { loadConfig, loadDeck, probeLocalRunner } from "../deck"
import { buildSecrets } from "../env"
import type { Actor, AgentAction, Build, Deck } from "../model"
import { vaultDir } from "../paths"
import { readProject } from "../project"
import { probeSshRunner, readSshRunners } from "../runners/ssh"
import type { Store } from "../store"
import { submitBuild } from "../submit"
import { setRollout } from "../updates/publish"
import { publishProjectUpdate, updateChannel } from "../updates/workflow"
import { openVault } from "../vault"
import { ApprovalError, waitForApproval } from "./approvals"
import { agentPermission } from "./permissions"
import { authenticateAgent } from "./tokens"

export const protocolVersion = "2025-06-18"

class ToolError extends Error {}

type Operation = {
  action: AgentAction
  summary: string
  run: (approvedBy?: Actor) => unknown
}

function tool<T extends z.ZodType>(
  description: string,
  schema: T,
  prepare: (args: z.output<T>) => Operation | Promise<Operation>,
) {
  return {
    description,
    inputSchema: z.toJSONSchema(schema),
    prepare(args: unknown) {
      const result = schema.safeParse(args)
      if (!result.success) throw new RpcError(-32602, "Invalid tool arguments.")
      return prepare(result.data)
    },
  }
}

const empty = z.strictObject({})
const buildId = z.number().int().positive()
const channelName = z.string().max(256).regex(updateChannel)
const percent = z.number().int().min(0).max(100)

function inside(root: string, path: string): boolean {
  const fromRoot = relative(root, path)
  return !!fromRoot && fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot)
}

function fromProject(build: Build, root: string): boolean {
  if (build.projectRoot !== undefined) return build.projectRoot === root
  // Older builds lack projectRoot. Verify their artifact before exposing history or using it.
  try {
    return !!build.artifact && inside(root, realpathSync(build.artifact))
  } catch {
    return false
  }
}

function makeTools({
  root,
  store,
  updateStore,
  active,
  by,
  sessionId,
  submit = submitBuild,
}: McpOptions & { active: Map<number, RunningBuild>; by: Actor; sessionId: string }) {
  const config = async () => (await loadConfig(root)).config
  const deck = () => loadDeck({ cwd: root, store, updateStore })
  const read = (summary: string, run: Operation["run"]): Operation => ({ action: "read", summary, run })
  const release = (channel: string, settings: Awaited<ReturnType<typeof config>>): AgentAction =>
    channel.toLowerCase() === "production" ||
    Object.keys(settings.profiles).some((name) => {
      const profile = resolveProfile(settings, name)
      return (name === "production" || profile.distribution === "store") && profile.channel === channel
    })
      ? "publishProduction"
      : "publishPreview"
  const getBuild = (id: number) => {
    const build = store.getBuild(id)
    if (!build || !fromProject(build, root)) throw new ToolError("Build not found in this project.")
    return build
  }
  return {
    list_builds: tool("List recent builds in this project.", empty, () =>
      read("List project builds", () =>
        store
          .listBuilds(-1)
          .filter((build) => fromProject(build, root))
          .slice(0, 50),
      ),
    ),
    get_build: tool(
      "Get a build, its log tail, and failure triage.",
      z.strictObject({ id: buildId, lines: z.number().int().min(1).max(400).default(100) }),
      ({ id, lines }) => read(`Read build #${id}`, () => ({ ...getBuild(id), logTail: store.tailLog(id, lines) })),
    ),
    start_build: tool(
      "Start an iOS or Android build.",
      z.strictObject({ platform: z.enum(["ios", "android"]), profile: z.string().min(1).max(256) }),
      ({ platform: os, profile: profileName }) => ({
        action: "build",
        summary: `Start ${os} build with profile ${profileName}`,
        run: async () => {
          const [project, settings] = await Promise.all([readProject(root), config()])
          const profile = resolveProfile(settings, profileName)
          const remote =
            profile.runner !== "local" && (await readSshRunners(root)).find(({ id }) => id === profile.runner)
          if (profile.runner !== "local" && !remote) throw new ToolError("The build profile names an unknown runner.")
          const runner = remote ? await probeSshRunner(remote) : probeLocalRunner()
          if (!runner.online || (os === "ios" && runner.os !== "macos"))
            throw new ToolError("The runner is unavailable for this platform.")
          const secrets = await buildSecrets(root, settings, profileName)
          const handle = startBuild({
            store,
            root,
            project,
            os,
            profileName,
            profile,
            runner,
            secrets,
            notify: settings.notify,
            cache: settings.cache,
            by,
          })
          active.set(handle.build.id, handle)
          const forget = () => active.delete(handle.build.id)
          void handle.done
            .then((finished) =>
              store.appendSessionEvent(sessionId, {
                at: Date.now(),
                state: finished.state,
                tool: "start_build",
                text: `Build #${finished.id} ${finished.state}`,
              }),
            )
            .then(forget, forget)
          return store.updateBuild(handle.build.id, { sessionId }) ?? handle.build
        },
      }),
    ),
    cancel_build: tool("Cancel a build started in this session.", z.strictObject({ id: buildId }), ({ id }) => ({
      action: "build",
      summary: `Cancel build #${id}`,
      run: () => {
        const handle = active.get(id)
        if (!handle) throw new ToolError("This session has no running build with that ID.")
        handle.cancel()
        return { id, canceled: true }
      },
    })),
    list_updates: tool("List update channels and published updates.", empty, () =>
      read("List project updates", () => ({
        channels: updateStore.listChannels(),
        updates: updateStore.listUpdates(50),
      })),
    ),
    publish_update: tool(
      "Publish an OTA update to a channel.",
      z.strictObject({ channel: channelName, message: z.string().max(2048) }),
      async ({ channel, message }) => {
        const settings = await config()
        return {
          action: release(channel, settings),
          summary: `Publish update to ${channel}`,
          run: async (approvedBy) => {
            if (release(channel, settings) === "publishProduction" && approvedBy?.kind !== "human") {
              throw new ToolError("Production updates require human approval.")
            }
            const result = await publishProjectUpdate({
              root,
              config: settings,
              store: updateStore,
              buildStore: store,
              channel,
              message,
            })
            if ("blocked" in result) {
              throw new ToolError(`Publish blocked for ${channel} because the native fingerprint changed.`)
            }
            return result.update
          },
        }
      },
    ),
    rollout_update: tool(
      "Set an update channel’s rollout percentage.",
      z.strictObject({ channel: channelName, percent }),
      async ({ channel, percent: rolloutPercent }) => {
        const settings = await config()
        const target = updateStore.listChannels().find(({ name }) => name === channel)
        return {
          action: release(channel, settings),
          summary: `Set ${channel} rollout to ${rolloutPercent}%${target?.updateId ? ` (${target.updateId})` : ""}`,
          run: () =>
            updateStore.transaction(() => {
              const current = updateStore.listChannels().find(({ name }) => name === channel)
              if (!target || !current || current.updateId !== target.updateId) {
                throw new ToolError("The channel or update changed before rollout.")
              }
              setRollout(updateStore, channel, rolloutPercent)
              return { channel, rolloutPercent }
            }),
        }
      },
    ),
    list_submissions: tool("List store submissions for this project.", empty, () =>
      read("List project submissions", () =>
        store
          .listSubmissions()
          .filter(({ buildId: id }) => {
            const build = store.getBuild(id)
            return build && fromProject(build, root)
          })
          .slice(0, 50),
      ),
    ),
    submit_build: tool(
      "Submit a successful build to its configured store after human approval.",
      z.strictObject({ id: buildId }),
      async ({ id }) => {
        const build = getBuild(id)
        const settings = await config()
        const track = build.os === "ios" ? "testflight" : (settings.submit?.android?.track ?? "internal")
        if (build.state !== "ok" || !build.artifact)
          throw new ToolError("A successful build with an artifact is required.")
        return {
          action: "submit",
          summary: `Submit ${build.os} build #${id} to ${track}`,
          run: async (approvedBy) => {
            if (approvedBy?.kind !== "human") throw new ToolError("Store submission requires human approval.")
            const current = getBuild(id)
            if (current.artifact !== build.artifact || current.state !== "ok" || current.os !== build.os) {
              throw new ToolError("The build changed before submission.")
            }
            const vault = await openVault(vaultDir())
            const shared = { build, store, approvedBy, vault, track }
            if (build.os === "ios") {
              const key = storedAscKey(vault, settings.submit)
              if (!key) throw new ToolError("An App Store Connect key is required in the vault.")
              return submit({ ...shared, target: "app-store", key })
            }
            const { androidPackage: packageName } = await readProject(root)
            if (!packageName) throw new ToolError("Set expo.android.package before submitting to Google Play.")
            return submit({ ...shared, target: "play", packageName })
          },
        }
      },
    ),
    get_release_notes: tool("Get generated store release notes.", empty, () =>
      read("Read release notes", async () => (await deck()).releaseNotes ?? null),
    ),
    project_status: tool("Get project metadata, profiles, and build and update status.", empty, () =>
      read("Read project status", async () => {
        const snapshot: Deck = await deck()
        return {
          project: snapshot.project,
          profiles: snapshot.profiles,
          runners: snapshot.runners.map(({ id, kind, os, online }) => ({ id, kind, os, online })),
          builds: store
            .listBuilds(-1)
            .filter((build) => fromProject(build, root))
            .slice(0, 50),
          channels: snapshot.channels,
        }
      }),
    ),
  }
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
}

export interface McpOptions {
  root: string
  store: Store
  updateStore: Store
  token: string
  submit?: typeof submitBuild
}

const requestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
})

const initSchema = z.object({
  protocolVersion: z.string(),
  capabilities: z.record(z.string(), z.unknown()),
  clientInfo: z.object({ name: z.string(), version: z.string() }),
})

/** Keep processing stdio while a tool is waiting, so a client can still ping or disconnect. */
export async function serveMcp(
  lines: AsyncIterable<string>,
  write: (line: string) => void,
  options: McpOptions,
): Promise<void> {
  const { store, token } = options
  const agent = authenticateAgent(store, token)
  if (!agent || agent.paused) throw new Error("Valid SHIPDECK_AGENT_TOKEN required.")
  const { id: agentId } = agent
  const sessionId = randomUUID()
  const by: Actor = { kind: "agent", name: agent.name }
  const shutdown = new AbortController()
  const active = new Map<number, RunningBuild>()
  const tools = makeTools({ ...options, root: realpathSync(options.root), by, active, sessionId })
  const pending = new Set<Promise<void>>()
  let phase: "new" | "initializing" | "ready" = "new"
  let working = 0

  const access = (action: AgentAction) => {
    shutdown.signal.throwIfAborted()
    const current = authenticateAgent(store, token)
    if (!current || current.id !== agentId || current.paused) throw new ToolError("The agent is paused or revoked.")
    const permission = agentPermission(action, current.permissions?.[action])
    if (permission === "never") throw new ToolError("This action is outside the agent’s permissions.")
    return permission
  }
  const emit = (message: object) => write(JSON.stringify({ jsonrpc: "2.0", ...message }))
  const rpcError = (id: string | number | null, code: number, message: string) => emit({ id, error: { code, message } })
  const content = (text: string, isError = false) => ({ content: [{ type: "text", text }], isError })

  async function call(params: unknown) {
    const parsed = z
      .object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).optional() })
      .safeParse(params)
    if (!parsed.success || !Object.hasOwn(tools, parsed.data.name))
      throw new RpcError(-32602, "Unknown tool or invalid parameters.")
    const name = parsed.data.name as keyof typeof tools
    const event = (state: Build["state"] | "waiting", text: string) =>
      store.appendSessionEvent(sessionId, { at: Date.now(), state, tool: name, text })
    working++
    try {
      store.updateAgent(agentId, { working: true, lastAction: name, lastActionAt: Date.now() })
      event("queued", "Tool requested")
      if (name === "submit_build") access("submit")
      const args = parsed.data.arguments ?? {}
      if (JSON.stringify(args).includes(token)) throw new ToolError("Tool arguments may not contain the agent token.")
      const request = await tools[name].prepare(args)
      let approvedBy: Actor | undefined
      if (access(request.action) === "ask") {
        event("waiting", "Waiting for human approval")
        approvedBy = await waitForApproval(
          store,
          {
            agentId,
            action: request.action,
            summary: request.summary,
            reason: name,
            sessionId,
          },
          { signal: shutdown.signal, checkAccess: () => access(request.action) },
        )
        event("ok", "Human approval recorded")
      }
      access(request.action)
      event("running", "Tool executing")
      const result: unknown = await request.run(approvedBy)
      event("ok", "Tool completed")
      return content(JSON.stringify(result))
    } catch (error) {
      const message =
        error instanceof ToolError || error instanceof ApprovalError ? error.message : "Tool execution failed."
      event(shutdown.signal.aborted ? "canceled" : "failed", message)
      if (error instanceof RpcError) throw error
      return content(message, true)
    } finally {
      working--
      store.updateAgent(agentId, { working: working > 0, lastActionAt: Date.now() })
    }
  }

  async function handle(line: string) {
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      return rpcError(null, -32700, "Parse error.")
    }
    const request = requestSchema.safeParse(raw)
    if (!request.success) return rpcError(null, -32600, "Invalid request.")
    const { id, method, params } = request.data
    if (id === undefined) {
      if (method === "notifications/initialized" && phase === "initializing") phase = "ready"
      return
    }
    try {
      let result: unknown
      if (method === "ping") {
        result = {}
      } else if (method === "initialize") {
        if (phase !== "new" || !initSchema.safeParse(params).success)
          throw new RpcError(-32602, "Invalid initialization.")
        store.insertSession({
          id: sessionId,
          agentId,
          startedBy: by,
          task: "MCP tools",
          startedAt: Date.now(),
          events: [],
        })
        phase = "initializing"
        result = {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "shipdeck", version: pkg.version },
        }
      } else {
        if (phase !== "ready") throw new RpcError(-32002, "Initialize the MCP session first.")
        if (method === "tools/list") {
          result = {
            tools: Object.entries(tools).map(([name, { description, inputSchema }]) => ({
              name,
              description,
              inputSchema,
            })),
          }
        } else if (method === "tools/call") {
          result = await call(params)
        } else {
          throw new RpcError(-32601, "Method not found.")
        }
      }
      if (!shutdown.signal.aborted) emit({ id, result })
    } catch (error) {
      if (shutdown.signal.aborted) return
      if (error instanceof RpcError) return rpcError(id, error.code, error.message)
      rpcError(id, -32603, "Internal error.")
    }
  }

  try {
    for await (const line of lines) {
      if (!line.trim()) continue
      const task = handle(line)
      pending.add(task)
      const forget = () => pending.delete(task)
      void task.then(forget, forget)
    }
  } finally {
    shutdown.abort()
    await Promise.allSettled([...pending])
    const builds = [...active.values()]
    for (const build of builds) build.cancel()
    await Promise.allSettled(builds.map(({ done }) => done))
  }
}
