import { parseArgs } from "node:util"
import { startBuild, startBuildAll } from "../core/build/run"
import { resolveProfile } from "../core/config"
import { loadConfig, probeLocalRunner } from "../core/deck"
import { buildSecrets } from "../core/env"
import { findProjectRoot, readProject } from "../core/project"
import { probeSshRunner } from "../core/runners/ssh"
import { openStore } from "../core/store"
import { readyRunner } from "./readyRunner"

export const BUILD_USAGE = "shipdeck build -p <ios|android|all> --profile <name> [--json]"

export async function buildCommand(args: string[], cwd = process.cwd()): Promise<number> {
  let platform: string | undefined
  let profileName: string | undefined
  let json: boolean | undefined
  try {
    const { values } = parseArgs({
      args,
      options: {
        platform: { type: "string", short: "p" },
        profile: { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    })
    if (values.help) {
      console.log(BUILD_USAGE)
      return 0
    }
    platform = values.platform
    profileName = values.profile
    json = values.json
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Invalid build arguments")
    return 2
  }
  if ((platform !== "ios" && platform !== "android" && platform !== "all") || !profileName?.trim()) {
    console.error(BUILD_USAGE)
    return 2
  }
  const root = findProjectRoot(cwd)
  if (!root) {
    console.error(`No supported project found from ${cwd}.`)
    return 1
  }

  try {
    const { config } = await loadConfig(root)
    if (!Object.hasOwn(config.profiles, profileName)) {
      console.error(`Unknown profile "${profileName}"`)
      return 2
    }
    const profile = resolveProfile(config, profileName)
    const configured = config.runners.find((runner) => runner.id === profile.runner)
    if (profile.runner !== "local" && !configured) {
      console.error(`Unknown runner "${profile.runner}". Add it to "runners" in shipdeck.json.`)
      return 2
    }
    const project = await readProject(root)
    const runner = configured ? await readyRunner(await probeSshRunner(configured)) : probeLocalRunner()
    const store = openStore()
    try {
      const options: Parameters<typeof startBuildAll>[0] = {
        store,
        root,
        project,
        profileName,
        profile,
        notify: config.notify,
        cache: config.cache,
        secrets: await buildSecrets(root, config, profileName),
        runner,
        by: { kind: "human", name: "you" },
        onLog: json
          ? undefined
          : (build, line) => {
              console.log((platform === "all" ? `[${build.os}] ` : "") + line.text)
            },
      }
      const handles = platform === "all" ? startBuildAll(options) : [startBuild({ ...options, os: platform })]
      const cancel = () => {
        for (const handle of handles) handle.cancel()
      }
      process.on("SIGINT", cancel)
      process.on("SIGTERM", cancel)
      try {
        const builds = await Promise.all(handles.map(({ done }) => done))
        if (json) {
          console.log(JSON.stringify(platform === "all" ? builds : builds[0]))
        } else {
          for (const build of builds) {
            if (build.triage) {
              const prefix = platform === "all" ? `[${build.os}] ` : ""
              for (const line of [build.triage.title, build.triage.cause, build.triage.fix]) {
                console.error(prefix + line)
              }
            }
          }
        }
        return builds.every((build) => build.state === "ok") ? 0 : 1
      } finally {
        process.off("SIGINT", cancel)
        process.off("SIGTERM", cancel)
      }
    } finally {
      store.close()
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not start the build")
    return 1
  }
}
