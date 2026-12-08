import type { Runner } from "../core/model"
import { probeSshRunner } from "../core/runners/ssh"

/** An ssh runner is probed right before a build so an offline host fails fast with a clear message. */
export async function readyRunner(runner: Runner): Promise<Runner> {
  if (runner.kind === "local") return runner
  if (!runner.ssh) throw new Error(`Runner ${runner.id} has no SSH settings in shipdeck.json`)
  const probed = runner.online ? runner : await probeSshRunner({ ...runner.ssh, id: runner.id, os: runner.os })
  if (!probed.online) throw new Error(`Runner ${runner.id} is offline: ssh ${probed.host} didn't answer`)
  return probed
}
