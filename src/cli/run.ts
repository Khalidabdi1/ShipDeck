import { realpathSync } from "node:fs"
import { userInfo } from "node:os"
import { join, resolve } from "node:path"
import pkg from "../../package.json" with { type: "json" }
import type { RunningBuild } from "../core/build/run"
import { signingMetadata, storedAscKey } from "../core/credentials/accounts"
import type { AscDevice } from "../core/credentials/asc"
import { registerDevices } from "../core/devices"
import type { Device } from "../core/model"
import { vaultDir } from "../core/paths"
import { openVault } from "../core/vault"
import type { AppProps } from "../tui/app/App"
import { BUILD_USAGE, buildCommand } from "./build"
import { CACHE_USAGE, cacheCommand } from "./cache"
import { AGENTS_USAGE, agentsCommand, MCP_USAGE, mcpCommand } from "./mcp"
import { PROJECT_USAGE, projectCommand } from "./projectCommands"
import { readyRunner } from "./readyRunner"
import { RUNNERS_USAGE, runnersCommand } from "./runners"
import {
  buildBelongsToProject,
  changeIosSigning,
  exportSigning,
  importAndroidSigning,
  projectAsc,
  STORE_USAGE,
  storeCommand,
  submitProjectBuild,
} from "./storeCommands"

export const VERSION: string = pkg.version

export async function run(argv: string[]): Promise<number> {
  const [cmd] = argv
  if (cmd === "--version" || cmd === "-v") {
    console.log(VERSION)
    return 0
  }
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log("shipdeck: self-hosted EAS for Expo. Run `shipdeck` in an Expo project to open the deck.")
    console.log(
      [
        BUILD_USAGE,
        ...CACHE_USAGE,
        ...Object.values(PROJECT_USAGE).flat(),
        ...Object.values(STORE_USAGE).flat(),
        ...[MCP_USAGE, AGENTS_USAGE, RUNNERS_USAGE].flat(),
        "shipdeck --demo [expo|exact|swift]",
        "shipdeck --version",
      ].join("\n"),
    )
    return 0
  }
  if (cmd === "credentials" || cmd === "devices" || cmd === "submit") return storeCommand(cmd, argv.slice(1))
  if (cmd === "build") return buildCommand(argv.slice(1))
  if (cmd === "cache") return cacheCommand(argv.slice(1))
  if (cmd === "mcp") return mcpCommand(argv.slice(1))
  if (cmd === "agents") return agentsCommand(argv.slice(1))
  if (cmd === "runners") return runnersCommand(argv.slice(1))
  if (cmd === "update" || cmd === "env" || cmd === "ci" || cmd === "serve" || cmd === "status")
    return projectCommand(cmd, argv.slice(1))
  if (cmd === "--demo") {
    // The Doop frames' demo projects: Harbor (Expo), Tidepool (Expo Exact, frame 24), Pocketlog (Swift, frame 25).
    const { demoDeck, demoExactDeck, demoSwiftDeck } = await import("../core/demo")
    const decks = { expo: demoDeck, exact: demoExactDeck, swift: demoSwiftDeck }
    const kind = argv[1] ?? "expo"
    if (!Object.hasOwn(decks, kind)) {
      console.error("Usage: shipdeck --demo [expo|exact|swift]")
      return 2
    }
    const { openDeck } = await import("../tui/run")
    await openDeck(decks[kind as keyof typeof decks](Date.now()))
    return 0
  }
  if (cmd === undefined) return openProject(process.cwd())
  console.error(`Unknown command: ${cmd}`)
  return 2
}

async function openProject(cwd: string): Promise<number> {
  const { findProjectRoot, projectConfigFile, readProject } = await import("../core/project")
  const root = findProjectRoot(cwd)
  if (!root) {
    console.error(`No Expo, Expo Exact, Flutter, Swift or Kotlin project found from ${cwd}. Try shipdeck --demo.`)
    return 1
  }

  const { loadConfig, loadDeck } = await import("../core/deck")
  const { startBuild, startBuildAll } = await import("../core/build/run")
  const { defaultConfig, resolveProfile, starterConfig, writeConfig } = await import("../core/config")
  const { openStore } = await import("../core/store")
  const { openDeck } = await import("../tui/run")
  const { openUpdateStore, publishProjectUpdate, projectUpdateStorage, localPublisher } = await import(
    "../core/updates/workflow"
  )
  const { rollback, setRollout } = await import("../core/updates/publish")
  const { deleteEnv, pullEnv, resolveProjectEnv, revealEnv, setEnv, buildSecrets } = await import("../core/env")
  const updateStore = openUpdateStore(root)
  const store = openStore()
  const active = new Map<number, RunningBuild>()
  let closing = false
  try {
    const deck = await loadDeck({ cwd: root, store, updateStore })
    let snapshot = deck
    const onReload = async (buildsOnly?: boolean) => {
      if (!buildsOnly) {
        snapshot = await loadDeck({ cwd: root, store, updateStore })
        return snapshot
      }
      const builds = store.listBuilds()
      return {
        ...snapshot,
        builds,
        submissions: store.listSubmissions(),
        logs: Object.fromEntries(builds.map(({ id }) => [id, store.tailLog(id, 400)])),
        now: Date.now(),
      }
    }
    const canonicalRoot = realpathSync(root)
    const localVault = () => openVault(vaultDir())
    const deviceRow = ({ id, attributes }: AscDevice): Device => ({
      id,
      name: attributes.name,
      udid: attributes.udid,
      os: "ios",
      model: "",
      owner: "",
      registered: attributes.status !== "DISABLED",
      inProfile: false,
      inProfileKnown: false,
    })
    let deviceCache: { expires: number; devices: Promise<Device[]> } | undefined
    const onLoadDevices = () => {
      if (!deviceCache || Date.now() >= deviceCache.expires) {
        const devices = (async () => {
          const { config } = await loadConfig(root)
          if (!storedAscKey(signingMetadata(), config.submit)) return []
          return (await (await projectAsc(await localVault(), root)).listDevices()).map(deviceRow)
        })()
        deviceCache = { expires: Date.now() + 60_000, devices }
        void devices.catch(() => {
          if (deviceCache?.devices === devices) deviceCache = undefined
        })
      }
      return deviceCache.devices
    }
    const onStartBuild: NonNullable<AppProps["onStartBuild"]> = async (choice) => {
      const os = choice.platform
      if (os !== "ios" && os !== "android" && os !== "all") throw new Error("Choose a platform")
      const [project, { config }] = await Promise.all([readProject(root), loadConfig(root)])
      if (closing) return
      const profile = resolveProfile(config, choice.profile)
      const listed = snapshot.runners.find((runner) => runner.id === choice.runner)
      if (!listed) throw new Error(`Unknown runner ${choice.runner}`)
      const runner = await readyRunner(listed)
      const options: Parameters<typeof startBuildAll>[0] = {
        store,
        root,
        project,
        profileName: choice.profile,
        profile,
        secrets: await buildSecrets(root, config, choice.profile),
        notify: config.notify,
        cache: config.cache,
        runner,
        by: { kind: "human", name: "you" },
      }
      const handles = os === "all" ? startBuildAll(options) : [startBuild({ ...options, os })]
      for (const handle of handles) {
        active.set(handle.build.id, handle)
        const forget = () => active.delete(handle.build.id)
        void handle.done.then(forget, forget)
      }
      return handles.map(({ build }) => build)
    }
    const onCancelBuild = (id: number) => {
      const handle = active.get(id)
      handle?.cancel()
      return handle !== undefined
    }
    const readBuildLog = (id: number, full: boolean) => (full ? store.readLog(id) : store.tailLog(id, 400))
    const onPauseAgent = (id: string, paused: boolean) => store.updateAgent(id, { paused })
    // The person at this terminal is the approver the MCP server waits for.
    const onResolveApproval = (id: string, decision: "approved" | "denied") =>
      store.resolveApproval(id, decision, { kind: "human", name: userInfo().username })
    const onLoadApprovals = () => store.listApprovals()
    // openDeck forwards its options to App.
    const actions: Omit<AppProps, "deck"> = {
      onReload,
      onLoadDevices,
      onAddDevice: async (name, udid) => {
        const asc = await projectAsc(await localVault(), root)
        await registerDevices({ asc, devices: [{ name, udid }] })
        deviceCache = undefined
        return onLoadDevices()
      },
      onIosSigning: async (action, bundleId, internal) => {
        await changeIosSigning({ action, bundleId, internal, root, vault: await localVault() })
      },
      onImportKeystore: async (path, alias) => importAndroidSigning(await localVault(), resolve(root, path), alias),
      onExportCredential: async (row, directory) => exportSigning(await localVault(), row, resolve(root, directory)),
      submissionBuilds: () => store.listBuilds(-1).filter((build) => buildBelongsToProject(build, canonicalRoot)),
      onSubmitBuild: async (build, target, track, rollout, approvedBy) => {
        if (!buildBelongsToProject(build, canonicalRoot)) throw new Error("Select a build from this project.")
        return submitProjectBuild({ root, vault: await localVault(), store, build, target, track, rollout, approvedBy })
      },
      onPauseAgent,
      onResolveApproval,
      onLoadApprovals,
      readBuildLog,
      onStartBuild,
      onCancelBuild,
      onSetEnv: async (profile, name, value, secret) => {
        const { config } = await loadConfig(root)
        await setEnv({ root, config, profile, name, value, secret })
      },
      onDeleteEnv: async (profile, name) => {
        const { config } = await loadConfig(root)
        await deleteEnv({ root, config, profile, name })
      },
      onPullEnv: async (profile) => {
        const { config } = await loadConfig(root)
        return pullEnv(root, profile, await resolveProjectEnv(root, config, profile))
      },
      onRevealEnv: async (profile, name) => {
        const { config } = await loadConfig(root)
        return revealEnv(root, config, profile, name)
      },
      onPublishUpdate: async (channel) => {
        const { config } = await loadConfig(root)
        return publishProjectUpdate({ root, config, store: updateStore, buildStore: store, channel })
      },
      onUpdateRollout: async (channel, percent) => setRollout(updateStore, channel, percent),
      onRollbackUpdate: async (channel) => {
        const { config } = await loadConfig(root)
        return rollback(updateStore, await projectUpdateStorage(root, config.updates), channel, { by: localPublisher })
      },
    }
    const firstRun = deck.config.every((entry) => entry.source !== "shipdeck.json")
    if (!firstRun) {
      await openDeck(deck, actions)
      return 0
    }

    const { easToShipdeck, readEasJson } = await import("../core/eas")
    let imported: ReturnType<typeof easToShipdeck>["config"] | undefined
    if (await Bun.file(join(root, "eas.json")).exists()) {
      try {
        imported = easToShipdeck(await readEasJson(root)).config
      } catch {
        // Setup can still create a fresh profile when eas.json cannot be read.
      }
    }
    deck.setup = {
      appConfigFile: projectConfigFile(root),
      easProfileCount: Object.keys(imported?.profiles ?? {}).length,
      androidSdk: deck.runners.find((runner) => runner.kind === "local")?.androidSdk,
    }
    await openDeck(deck, {
      firstRun,
      ...actions,
      onFirstRunContinue: async (choice) => {
        const framework = deck.project.framework ?? "expo"
        const config =
          choice === "write" && framework !== "expo"
            ? starterConfig(framework)
            : choice === "import"
              ? imported
              : { profiles: { production: defaultConfig().profiles.production ?? {} }, runners: [] }
        if (!config) throw new Error("No EAS profiles to import")
        for (const profile of Object.keys(config.profiles)) resolveProfile(config, profile)
        await writeConfig(root, config, { exclusive: true })
        return onReload()
      },
    })
    return 0
  } finally {
    closing = true
    for (const handle of active.values()) handle.cancel()
    await Promise.allSettled([...active.values()].map(({ done }) => done))
    store.close()
    updateStore.close()
  }
}
