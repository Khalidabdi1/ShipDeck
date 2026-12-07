import { join } from "node:path"
import pkg from "../../package.json" with { type: "json" }

export const VERSION: string = pkg.version

export async function run(argv: string[]): Promise<number> {
  const [cmd] = argv
  if (cmd === "--version" || cmd === "-v") {
    console.log(VERSION)
    return 0
  }
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log("shipdeck: self-hosted EAS for Expo. Run `shipdeck` in an Expo project to open the deck.")
    return 0
  }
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
  const { findProjectRoot, projectConfigFile } = await import("../core/project")
  const root = findProjectRoot(cwd)
  if (!root) {
    console.error(`No Expo project found from ${cwd}. Try shipdeck --demo.`)
    return 1
  }

  const { loadDeck } = await import("../core/deck")
  const { openStore } = await import("../core/store")
  const { openDeck } = await import("../tui/run")
  const store = openStore()
  try {
    const onReload = () => loadDeck({ cwd: root, store })
    const readBuildLog = (id: number, full: boolean) => (full ? store.readLog(id) : store.tailLog(id))
    const onPauseAgent = (id: string, paused: boolean) => store.updateAgent(id, { paused })
    const deck = await onReload()
    const firstRun = deck.config.every((entry) => entry.source !== "shipdeck.json")
    if (!firstRun) {
      await openDeck(deck, { onReload, onPauseAgent, readBuildLog })
      return 0
    }

    const { easToShipdeck, readEasJson } = await import("../core/eas")
    const { defaultConfig, resolveProfile, writeConfig } = await import("../core/config")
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
      onReload,
      onPauseAgent,
      readBuildLog,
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
    store.close()
  }
}
