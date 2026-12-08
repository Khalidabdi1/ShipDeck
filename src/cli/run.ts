import { join } from "node:path"
import pkg from "../../package.json" with { type: "json" }
import type { RunningBuild } from "../core/build/run"
import type { AppProps } from "../tui/app/App"
import { BUILD_USAGE, buildCommand } from "./build"
import { PROJECT_USAGE, projectCommand } from "./projectCommands"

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
      [BUILD_USAGE, ...Object.values(PROJECT_USAGE).flat(), "shipdeck --demo", "shipdeck --version"].join("\n"),
    )
    return 0
  }
  if (cmd === "build") return buildCommand(argv.slice(1))
  if (cmd === "update" || cmd === "env" || cmd === "ci" || cmd === "serve" || cmd === "status")
    return projectCommand(cmd, argv.slice(1))
  if (cmd === "--demo") {
    const { demoDeck } = await import("../core/demo")
    const { openDeck } = await import("../tui/run")
    await openDeck(demoDeck(Date.now()))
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
    console.error(`No Expo project found from ${cwd}. Try shipdeck --demo.`)
    return 1
  }

  const { loadConfig, loadDeck } = await import("../core/deck")
  const { startBuild, startBuildAll } = await import("../core/build/run")
  const { defaultConfig, resolveProfile, writeConfig } = await import("../core/config")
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
        logs: Object.fromEntries(builds.map(({ id }) => [id, store.tailLog(id, 400)])),
        now: Date.now(),
      }
    }
    const onStartBuild: NonNullable<AppProps["onStartBuild"]> = async (choice) => {
      const os = choice.platform
      if (os !== "ios" && os !== "android" && os !== "all") throw new Error("Choose a platform")
      const [project, { config }] = await Promise.all([readProject(root), loadConfig(root)])
      if (closing) return
      const profile = resolveProfile(config, choice.profile)
      const runner = snapshot.runners.find((runner) => runner.id === choice.runner && runner.kind === "local")
      if (!runner) throw new Error("Starting builds on SSH runners isn't available yet")
      const options: Parameters<typeof startBuildAll>[0] = {
        store,
        root,
        project,
        profileName: choice.profile,
        profile,
        secrets: await buildSecrets(root, config, choice.profile),
        notify: config.notify,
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
    // openDeck forwards its options to App.
    const actions: Omit<AppProps, "deck"> = {
      onReload,
      onPauseAgent,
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
        const config =
          choice === "import"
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
