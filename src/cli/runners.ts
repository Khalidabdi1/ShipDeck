import { parseArgs } from "node:util"
import { probeLocalRunner } from "../core/deck"
import { findProjectRoot } from "../core/project"
import { probeSshRunner, readSshRunners } from "../core/runners/ssh"

export const RUNNERS_USAGE = "shipdeck runners [list|check <id>] [--json]"

export async function runnersCommand(args: string[], cwd = process.cwd()): Promise<number> {
  let parsed: ReturnType<typeof parseRunnerArgs>
  try {
    parsed = parseRunnerArgs(args)
  } catch {
    console.error(RUNNERS_USAGE)
    return 2
  }
  const { values, positionals } = parsed
  const [action = "list", id] = positionals
  if (values.help) {
    console.log(RUNNERS_USAGE)
    return 0
  }
  if (
    (action !== "list" && action !== "check") ||
    positionals.length > (action === "list" ? 1 : 2) ||
    (action === "check" && !id)
  ) {
    console.error(RUNNERS_USAGE)
    return 2
  }
  const root = findProjectRoot(cwd)
  if (!root) {
    console.error("No supported project found.")
    return 1
  }
  try {
    const configured = await readSshRunners(root)
    if (action === "check") {
      const config = configured.find((runner) => runner.id === id)
      const runner = id === "local" ? probeLocalRunner() : config && (await probeSshRunner(config))
      if (!runner) {
        console.error("Unknown runner ID.")
        return 1
      }
      console.log(
        values.json
          ? JSON.stringify(runner)
          : [
              runner.id,
              runner.online ? "online" : "offline",
              runner.online ? `${runner.os} ${runner.osVersion}` : undefined,
              runner.xcode && `Xcode ${runner.xcode}`,
              runner.jdk && `JDK ${runner.jdk}`,
              runner.node && `Node ${runner.node}`,
            ]
              .filter(Boolean)
              .join("\t"),
      )
      return runner.online ? 0 : 1
    }
    const runners = [
      { id: "local", kind: "local" },
      ...configured.map(({ id, host, user, port, path, workdir, os }) => ({
        id,
        kind: "ssh",
        host,
        user,
        port,
        path: path ?? workdir,
        os,
      })),
    ]
    console.log(
      values.json
        ? JSON.stringify(runners)
        : runners
            .map(({ id, kind, ...rest }) =>
              [id, kind, "host" in rest ? rest.host : undefined].filter(Boolean).join("\t"),
            )
            .join("\n"),
    )
    return 0
  } catch {
    console.error("Could not read or check ShipDeck runners.")
    return 1
  }
}

function parseRunnerArgs(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
}
