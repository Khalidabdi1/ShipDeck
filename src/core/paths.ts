import { homedir } from "node:os"
import { join, resolve } from "node:path"

/** Return the ShipDeck data directory for the current process. */
export function shipdeckHome(): string {
  return process.env.SHIPDECK_HOME || join(homedir(), ".shipdeck")
}

/** Return the default SQLite database path. */
export function dbPath(): string {
  return join(shipdeckHome(), "shipdeck.db")
}

/** Return the local credential vault directory. */
export function vaultDir(): string {
  return join(shipdeckHome(), "vault")
}

/** Return the local build cache directory. */
export function cacheDir(): string {
  return resolve(process.env.SHIPDECK_CACHE_DIR || join(shipdeckHome(), "cache"))
}
