import { createInterface } from "node:readline/promises"
import { parseArgs } from "node:util"
import { writeCiWorkflow } from "../core/ci"
import { loadConfig, loadDeck } from "../core/deck"
import { deleteEnv, listEnv, pullEnv, resolveProjectEnv, setEnv } from "../core/env"
import { vaultDir } from "../core/paths"
import { findProjectRoot } from "../core/project"
import { openStore } from "../core/store"
import { rollback, setRollout } from "../core/updates/publish"
import { loadUpdatesSigningKey, serveUpdates } from "../core/updates/serve"
import {
  localPublisher,
  openUpdateStore,
  projectUpdateStorage,
  publishProjectUpdate,
  updateChannel,
} from "../core/updates/workflow"
import { openVault } from "../core/vault"
import { refuseAgent } from "./agentGuard"

export const PROJECT_USAGE = {
  update: [
    "shipdeck update --channel <name> [--message <text>] [--platform ios|android|all] [--json]",
    "shipdeck update rollback --channel <name> [--json]",
    "shipdeck update rollout --channel <name> <percent> [--json]",
  ],
  serve: ["shipdeck serve [--port 3000] [--host 127.0.0.1]"],
  env: [
    "shipdeck env [list] [--json]",
    "shipdeck env set NAME VALUE [--secret] --profile P",
    "shipdeck env rm NAME --profile P",
    "shipdeck env pull --profile P [--json]",
  ],
  ci: ["shipdeck ci init [--force] [--platforms ios,android] [--profile production] [--json]"],
  status: ["shipdeck status [--json]"],
} as const

type Command = keyof typeof PROJECT_USAGE
const flag = { type: "boolean" } as const
const option = { type: "string" } as const
const output = (json: boolean | undefined, data: unknown, display: string) =>
  console.log(json ? JSON.stringify(data) : display)

function usage(command: Command, error?: string): number {
  const lines = PROJECT_USAGE[command].join("\n")
  if (error !== undefined) {
    console.error(error ? `${error}\n${lines}` : lines)
    return 2
  }
  console.log(lines)
  return 0
}

async function approveProduction(channel: string, action: string): Promise<boolean> {
  if (channel.toLowerCase() !== "production") return true
  refuseAgent(`Production ${action}`)
  if (!process.stdin.isTTY || !process.stderr.isTTY) return false
  const prompt = createInterface({ input: process.stdin, output: process.stderr })
  try {
    return (await prompt.question(`Type production to confirm ${action}: `)).trim() === "production"
  } finally {
    prompt.close()
  }
}

function parseProjectArgs(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      channel: option,
      platform: option,
      message: option,
      profile: option,
      secret: flag,
      force: flag,
      platforms: option,
      port: option,
      host: option,
      json: flag,
      help: { ...flag, short: "h" },
    },
  })
}

export async function projectCommand(command: Command, args: string[], cwd = process.cwd()): Promise<number> {
  let parsed: ReturnType<typeof parseProjectArgs>
  try {
    parsed = parseProjectArgs(args)
  } catch (error) {
    return usage(command, error instanceof Error ? error.message : "Invalid arguments")
  }
  const { values, positionals, tokens } = parsed
  if (values.help) return usage(command)
  const [action, arg, value] = positionals
  const allowed = {
    update: ["json", "channel", ...(action === "rollback" || action === "rollout" ? [] : ["platform", "message"])],
    env:
      action === "set"
        ? ["secret", "profile"]
        : action === "rm"
          ? ["profile"]
          : action === "pull"
            ? ["profile", "json"]
            : ["json"],
    ci: ["force", "platforms", "profile", "json"],
    serve: ["host", "port"],
    status: ["json"],
  }
  const invalid = tokens.find((token) => token.kind === "option" && !allowed[command].includes(token.name))
  if (invalid?.kind === "option") return usage(command, `Unexpected option ${invalid.rawName}`)
  const platform = values.platform ?? "all"
  const channel = values.channel
  const percent = Number(arg)
  const profile = values.profile ?? (command === "ci" ? "production" : "")
  const port = Number(values.port ?? 3000)
  const host = values.host ?? "127.0.0.1"
  const platforms = (values.platforms ?? "ios,android").split(",")
  switch (command) {
    case "update":
      if (
        !channel ||
        !updateChannel.test(channel) ||
        (platform !== "ios" && platform !== "android" && platform !== "all") ||
        (action === "rollout"
          ? positionals.length !== 2 || !/^\d+$/.test(arg ?? "") || percent > 100
          : positionals.length !== (action === "rollback" ? 1 : 0))
      )
        return usage(command, "")
      break
    case "env":
      if (action === "set" || action === "rm" || action === "pull") {
        if (
          positionals.length !== (action === "set" ? 3 : action === "rm" ? 2 : 1) ||
          !updateChannel.test(profile) ||
          (action !== "pull" && !/^[A-Z_][A-Z0-9_]*$/.test(arg ?? "")) ||
          (values.secret && arg?.startsWith("EXPO_PUBLIC_"))
        )
          return usage(command, "Invalid environment arguments")
      } else if (action !== undefined && (action !== "list" || positionals.length !== 1)) return usage(command, "")
      break
    case "ci":
      if (
        action !== "init" ||
        positionals.length !== 1 ||
        !updateChannel.test(profile) ||
        platforms.some((os) => os !== "ios" && os !== "android")
      )
        return usage(command, "")
      break
    case "serve":
      if (
        positionals.length ||
        !/^\d+$/.test(values.port ?? "3000") ||
        port < 1 ||
        port > 65535 ||
        !/^[A-Za-z0-9.:-]+$/.test(host)
      )
        return usage(command, "")
      break
    case "status":
      if (positionals.length) return usage(command, "")
  }

  const root = findProjectRoot(cwd)
  if (!root) {
    console.error(`No supported project found from ${cwd}.`)
    return 1
  }
  try {
    if (command === "ci") {
      const path = await writeCiWorkflow(
        root,
        {
          platforms: platforms.filter((os) => os === "ios" || os === "android"),
          profile,
        },
        { force: values.force },
      )
      output(values.json, { path }, path)
      return 0
    }
    const { config } = await loadConfig(root)
    if (command === "env") {
      if (!action || action === "list") {
        const rows = listEnv(root, config)
        output(
          values.json,
          rows,
          rows
            .map((row) =>
              Object.entries(row.values)
                .filter(([profile, value]) => value !== null || row.secretProfiles?.includes(profile))
                .map(([profile, value]) => `${profile}\t${row.name}\t${value ?? "••••••••••••"}`)
                .join("\n"),
            )
            .join("\n"),
        )
      } else {
        if (!Object.hasOwn(config.profiles, profile)) return usage(command, `Unknown profile "${profile}"`)
        if (action === "pull") {
          const path = await pullEnv(root, profile, await resolveProjectEnv(root, config, profile))
          output(values.json, { path }, path)
        } else if (arg !== undefined) {
          const entry = { root, config, profile, name: arg }
          if (action === "set" && value !== undefined) await setEnv({ ...entry, value, secret: values.secret ?? false })
          else await deleteEnv(entry)
        }
      }
      return 0
    }

    if (command === "update" && channel && !(await approveProduction(channel, action ?? "publish"))) {
      console.error("Production updates require interactive human approval.")
      return 1
    }
    const store = openUpdateStore(root)
    try {
      if (command === "serve") {
        const updates = config.updates
        if (!updates) throw new Error("Updates storage is not configured in shipdeck.json")
        const storage = await projectUpdateStorage(root, updates)
        const signing = updates.codeSigning
        const signingKey = signing && (await loadUpdatesSigningKey(await openVault(vaultDir()), signing.keyId))
        const basePath = new URL(updates.url).pathname.replace(/\/+$/, "")
        const server = serveUpdates({ host, port, store, storage, signingKey, basePath })
        try {
          console.log(
            `Listening on ${server.url.origin}. Set app.json expo.updates.url to ${updates.url.replace(/\/+$/, "")}/manifest`,
          )
          await new Promise<void>((resolve) => {
            const stop = () => {
              process.off("SIGINT", stop)
              process.off("SIGTERM", stop)
              resolve()
            }
            process.on("SIGINT", stop)
            process.on("SIGTERM", stop)
          })
        } finally {
          await server.stop(true)
        }
      } else if (command === "update" && channel) {
        if (action === "rollout") {
          setRollout(store, channel, percent)
          output(values.json, { channel, rolloutPercent: percent }, `Set ${channel} rollout to ${percent}%`)
        } else if (action === "rollback") {
          const storage = await projectUpdateStorage(root, config.updates)
          const update = await rollback(store, storage, channel, { by: localPublisher })
          output(values.json, update, `Rolled back ${channel} (${update.id})`)
        } else {
          const buildStore = openStore()
          try {
            const result = await publishProjectUpdate({
              root,
              config,
              store,
              buildStore,
              channel,
              platform: platform as "all" | "ios" | "android",
              message: values.message,
            })
            if ("blocked" in result) {
              const blocked = result.blocked
              const changes = blocked.changes.map(({ kind, label, detail }) => `${kind} ${label} (${detail})`)
              const message = [
                `Publish blocked for ${channel}. Native fingerprint changed since build ${blocked.baselineBuildNumber} (${blocked.baselineFingerprint} → ${blocked.currentFingerprint}).`,
                ...changes,
              ].join("\n")
              if (values.json) console.log(JSON.stringify(result))
              else console.error(message)
              return 1
            }
            output(values.json, result.update, `Published ${result.update.id} to ${channel}`)
          } finally {
            buildStore.close()
          }
        }
      } else if (command === "status") {
        const buildStore = openStore()
        try {
          const deck = await loadDeck({ cwd: root, store: buildStore, updateStore: store })
          output(
            values.json,
            deck,
            `${deck.project.name} · ${deck.builds.length} builds · ${deck.channels.length} channels`,
          )
        } finally {
          buildStore.close()
        }
      }
    } finally {
      store.close()
    }
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : `Could not run shipdeck ${command}`)
    return 1
  }
}
