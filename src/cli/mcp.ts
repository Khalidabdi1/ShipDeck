import { createInterface } from "node:readline"
import { parseArgs } from "node:util"
import { serveMcp } from "../core/agents/mcp"
import { permissionPresets } from "../core/agents/permissions"
import { addAgent, authenticateAgent, revokeAgent } from "../core/agents/tokens"
import { loadConfig } from "../core/deck"
import { findProjectRoot } from "../core/project"
import { openStore } from "../core/store"
import { openUpdateStore } from "../core/updates/workflow"

export const MCP_USAGE = "shipdeck mcp"
export const AGENTS_USAGE =
  "shipdeck agents add <name> [--permissions read-only|build|preview|release] | revoke <name> | list [--json]"

export async function mcpCommand(args: string[], cwd = process.cwd()): Promise<number> {
  if (args.length) {
    console.error(MCP_USAGE)
    return args.length === 1 && ["--help", "-h"].includes(args[0] ?? "") ? 0 : 2
  }
  const token = process.env.SHIPDECK_AGENT_TOKEN
  // Project commands inherit the environment. Keep the authentication secret out of their subprocesses.
  delete process.env.SHIPDECK_AGENT_TOKEN
  try {
    const store = openStore()
    try {
      const agent = authenticateAgent(store, token)
      if (!token || !agent || agent.paused) {
        console.error("Valid SHIPDECK_AGENT_TOKEN required.")
        return 1
      }
      const root = findProjectRoot(cwd)
      if (!root) {
        console.error("No supported project found.")
        return 1
      }
      const updateStore = openUpdateStore(root)
      const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
      const stop = () => lines.close()
      process.on("SIGINT", stop)
      process.on("SIGTERM", stop)
      try {
        await serveMcp(lines, (line) => process.stdout.write(`${line}\n`), { root, store, updateStore, token })
      } finally {
        process.off("SIGINT", stop)
        process.off("SIGTERM", stop)
        lines.close()
        process.stdin.pause()
        updateStore.close()
      }
    } finally {
      store.close()
    }
    return 0
  } catch {
    console.error("Could not run the ShipDeck MCP server.")
    return 1
  }
}

export async function agentsCommand(args: string[], cwd = process.cwd()): Promise<number> {
  let parsed: ReturnType<typeof parseAgentArgs>
  try {
    parsed = parseAgentArgs(args)
  } catch {
    console.error(AGENTS_USAGE)
    return 2
  }
  const { values, positionals } = parsed
  const [action, name] = positionals
  const preset = values.permissions
  if (values.help) {
    console.log(AGENTS_USAGE)
    return 0
  }
  if (
    (action !== "add" && action !== "list" && action !== "revoke") ||
    positionals.length !== (action === "list" ? 1 : 2) ||
    (values.json && action !== "list") ||
    (preset !== undefined && (action !== "add" || !Object.hasOwn(permissionPresets, preset)))
  ) {
    console.error(AGENTS_USAGE)
    return 2
  }
  try {
    const store = openStore()
    try {
      if (action === "list") {
        const issued = new Set(store.listAgentTokens().map(({ agentId }) => agentId))
        const agents = store.listAgents().map((agent) => ({ ...agent, tokenActive: issued.has(agent.id) }))
        console.log(
          values.json
            ? JSON.stringify(agents)
            : agents.map((agent) => `${agent.name}\t${agent.tokenActive ? "active" : "inactive"}`).join("\n"),
        )
      } else if (action === "revoke" && name) {
        if (!revokeAgent(store, name)) {
          console.error("No active token for that agent.")
          return 1
        }
      } else if (name) {
        const root = findProjectRoot(cwd)
        const permissions = preset
          ? permissionPresets[preset as keyof typeof permissionPresets]
          : root && (await loadConfig(root)).config.agents?.defaults
        console.log(addAgent(store, name, permissions || undefined))
      }
    } finally {
      store.close()
    }
    return 0
  } catch (error) {
    console.error(
      error instanceof Error && /^(Invalid agent name|An agent already uses)/.test(error.message)
        ? error.message
        : "Could not manage ShipDeck agents.",
    )
    return 1
  }
}

function parseAgentArgs(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      permissions: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
}
