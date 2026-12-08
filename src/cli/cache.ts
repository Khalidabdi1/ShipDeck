import { lstatSync, rmSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { cacheKinds, cacheSize } from "../core/build/cache"
import { cacheDir } from "../core/paths"

export const CACHE_USAGE = ["shipdeck cache [--json]", "shipdeck cache clear [--kind gradle|pods|derived] [--json]"]

export function cacheCommand(args: string[]): number {
  const usage = CACHE_USAGE.join("\n")
  let parsed: ReturnType<typeof parseCacheArgs>
  try {
    parsed = parseCacheArgs(args)
  } catch {
    console.error(usage)
    return 2
  }
  const { values, positionals } = parsed
  if (values.help) {
    console.log(usage)
    return 0
  }
  const clear = positionals.length === 1 && positionals[0] === "clear"
  const selected = cacheKinds.find((kind) => kind === values.kind)
  if ((positionals.length > 0 && !clear) || (values.kind !== undefined && (!clear || !selected))) {
    console.error(usage)
    return 2
  }

  const directory = cacheDir()
  try {
    if (clear) {
      const removed = []
      for (const kind of selected ? [selected] : cacheKinds) {
        const path = join(directory, kind)
        if (!lstatSync(path, { throwIfNoEntry: false })) continue
        rmSync(path, { recursive: true, force: true })
        removed.push(kind)
      }
      console.log(
        values.json
          ? JSON.stringify({ directory, removed })
          : removed.length
            ? `Removed ${removed.join(", ")} from ${directory}`
            : `No matching caches in ${directory}`,
      )
    } else {
      const kinds = Object.fromEntries(cacheKinds.map((kind) => [kind, cacheSize(join(directory, kind))]))
      console.log(
        values.json
          ? JSON.stringify({ directory, kinds })
          : [
              directory,
              ...Object.entries(kinds).map(
                ([kind, size]) => `${kind}\t${size.bytes} bytes${size.partial ? " (partial)" : ""}`,
              ),
            ].join("\n"),
      )
    }
    return 0
  } catch {
    console.error("Could not clear the ShipDeck cache.")
    return 1
  }
}

function parseCacheArgs(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      kind: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  })
}
