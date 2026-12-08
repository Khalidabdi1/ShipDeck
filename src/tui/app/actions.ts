import type { Agent, AgentAction, Build, Deck, Permission, Submission } from "../../core/model"
import type { NewBuildState } from "../screens/newBuildState"
import { channelHistory } from "../screens/Updates"
import type { Flash } from "./Shell"
import type { SectionId } from "./sections"

export function unavailable(action: string): Flash {
  return { tone: "info", text: `${action} isn't available yet: it's planned for v0.1.0 (see ROADMAP.md).` }
}

export function nextChoice<T>(choices: readonly T[], current: T): T | undefined {
  return choices[(choices.indexOf(current) + 1) % choices.length]
}

export function rolloutAfter(percent: number): number {
  return nextChoice([10, 25, 50, 100], percent) ?? 10
}

export function permissionAfter(agent: Agent, action: AgentAction): Permission {
  if (action === "credentials") return "never"
  const current = agent.permissions[action]
  if (action === "submit" || action === "publishProduction") return current === "ask" ? "never" : "ask"
  return nextChoice<Permission>(["always", "ask", "never"], current) ?? "never"
}

export function nextBuildId(deck: Deck): number {
  return deck.builds.reduce((max, build) => Math.max(max, build.id), 0) + 1
}

export function retryBuild(build: Build, deck: Deck): Build {
  return {
    ...build,
    id: nextBuildId(deck),
    state: "queued",
    createdAt: deck.now,
    finishedAt: undefined,
    progress: undefined,
    artifact: undefined,
    triage: undefined,
    cache: undefined,
    sessionId: undefined,
    provenance: undefined,
    steps: build.steps.map(({ name }) => ({ name, state: "queued" })),
  }
}

export function startBuild(state: NewBuildState, deck: Deck): Build {
  return {
    id: nextBuildId(deck),
    // The demo starts one build, and each build record has one platform.
    os: state.platform === "android" ? "android" : "ios",
    profile: state.profile,
    runner: state.runner,
    by: { kind: "human", name: "you" },
    version: deck.project.version,
    buildNumber: deck.project.buildNumber + Number(deck.project.autoIncrement ?? false),
    commit: deck.builds[0]?.commit ?? "HEAD",
    branch: deck.builds[0]?.branch ?? "",
    createdAt: deck.now,
    state: "running",
    progress: 0,
    steps: [{ name: "Resolve profile", state: "running" }],
  }
}

interface SectionAction {
  flash: Flash
  deck?: Partial<Deck>
  go?: SectionId
  selected?: number
}

const missing = (text: string): SectionAction => ({ flash: { tone: "info", text } })
const planned = (action: string): SectionAction => ({ flash: unavailable(action) })
const demo = (text: string, changes?: Partial<Deck>): SectionAction => ({
  flash: { tone: "ok", text: `${text} (demo)` },
  deck: changes,
})

function updateAction(key: string, deck: Deck, selected: number, lower: number): SectionAction | undefined {
  if (key === "p") return planned("Publishing updates")
  if (key === "s" && !deck.channels.length) return planned("Setting up updates")
  const actions = { "%": "Changing update rollout", b: "Rolling back updates", m: "Promoting updates" }
  const action = actions[key as keyof typeof actions]
  if (!action) return
  if (!deck.demo) return planned(action)
  const channel = deck.channels[selected]
  if (!channel) return missing("No channel selected")
  if (key === "%") {
    const rolloutPercent = rolloutAfter(channel.rolloutPercent)
    return demo(`Set ${channel.name} rollout to ${rolloutPercent}%`, {
      channels: deck.channels.map((entry) => (entry === channel ? { ...entry, rolloutPercent } : entry)),
      updates: deck.updates.map((entry) => (entry.id === channel.updateId ? { ...entry, rolloutPercent } : entry)),
    })
  }
  const history = channelHistory(channel, deck.updates)
  if (key === "b") {
    const live = history.findIndex((update) => update.id === channel.updateId)
    const previous = live >= 0 ? history.slice(live + 1).find((update) => !update.rolledBack) : undefined
    return previous
      ? demo(`Rolled back ${channel.name} to ${previous.id}`)
      : missing("No previous update to roll back to")
  }
  const update = history[lower] ?? history.find((entry) => entry.id === channel.updateId)
  if (!update) return missing("No update to promote")
  if (channel.name === "production") return missing("Select a non-production channel to promote")
  return demo(`Promoted ${update.id} from ${channel.name} to production`)
}

function submissionTrack(submission: Submission): string {
  const current = submission.track.toLowerCase().split(" ")[0] ?? ""
  const tracks = submission.store === "play" ? ["internal", "alpha", "beta", "production"] : ["testflight", "app-store"]
  return nextChoice(tracks, current) ?? submission.track
}

function submitAction(key: string, deck: Deck, selected: number): SectionAction | undefined {
  if (key === "n")
    return deck.demo ? { ...demo("Opened Builds to select a build"), go: "builds" } : planned("Submitting")
  if (!["enter", "t", "%"].includes(key)) return
  const submission = deck.submissions[selected]
  if (key === "enter")
    return missing(submission?.detail ?? (submission ? "No submission details" : "No submission selected"))
  if (key === "%" && submission && submission.store !== "play")
    return missing("Rollout applies to Google Play submissions")
  if (!deck.demo) return planned(key === "t" ? "Changing submission tracks" : "Changing submission rollout")
  if (!submission) return missing("No submission selected")
  const replace = (replacement: Submission) => ({
    submissions: deck.submissions.map((entry) => (entry === submission ? replacement : entry)),
  })
  if (key === "t") {
    const track = submissionTrack(submission)
    const rolloutPercent = submission.rolloutPercent ?? Number(/(\d+)%$/.exec(submission.track)?.[1] ?? 100)
    return demo(
      `Set track to ${track}`,
      replace({
        ...submission,
        track,
        rolloutPercent: submission.store === "play" && track === "production" ? rolloutPercent : undefined,
      }),
    )
  }
  const current = submission.rolloutPercent ?? Number(/(\d+)%$/.exec(submission.track)?.[1] ?? 100)
  const rolloutPercent = rolloutAfter(current)
  return demo(
    `Set submission rollout to ${rolloutPercent}%`,
    replace({
      ...submission,
      track: submission.track.replace(/ \d+%$/, ""),
      rolloutPercent,
    }),
  )
}

export function sectionAction(
  section: SectionId,
  key: string,
  deck: Deck,
  selected: number,
  lower: number,
): SectionAction | undefined {
  switch (section) {
    case "builds": {
      const build = deck.builds[selected]
      if (key === "r") {
        if (!build || (build.state !== "failed" && build.state !== "canceled"))
          return missing("Select a failed or canceled build to retry")
        if (!deck.demo) return planned("Retrying builds")
        const retry = retryBuild(build, deck)
        return { ...demo(`Queued build #${retry.id}`, { builds: [retry, ...deck.builds] }), selected: 0 }
      }
      if (key === "s") return deck.demo ? { ...demo("Opened Submit"), go: "submit" } : planned("Submitting")
      if (key === "a" && !deck.builds.length) return { ...missing("Opened Runners"), go: "runners" }
      if (key === "i") {
        if (!deck.demo) return planned("Installing builds")
        if (build?.state !== "ok") return missing("Select a finished build to install")
        const device = deck.devices.find((entry) => entry.os === build.os && entry.connection)
        if (!device) return missing("No compatible device connected")
        return demo(`Installed build #${build.id} on ${device.name}`, {
          devices: deck.devices.map((entry) =>
            entry === device ? { ...entry, installedBuild: `#${build.id} ${build.profile}` } : entry,
          ),
        })
      }
      if (key === "enter") return missing("No build selected")
      break
    }
    case "updates":
      return updateAction(key, deck, selected, lower)
    case "submit":
      return submitAction(key, deck, selected)
    case "env":
      if (key === "a") return planned("Adding environment variables")
      if (key === "enter") return planned("Editing environment variables")
      if (key === "p") return planned("Pulling .env")
      if (key === "x" && !deck.demo) return planned("Deleting environment variables")
      break
    case "agents":
      if (key === "a") return planned("Adding agents")
      break
    case "config":
      if (key === "enter") return planned("Editing config values")
      break
    case "credentials": {
      const credential = deck.credentials[selected]
      if (!["g", "r", "u", "x"].includes(key)) break
      const labels = {
        g: "Generating credentials",
        r: "Renewing credentials",
        u: "Uploading credentials",
        x: "Exporting credentials",
      }
      if (!deck.demo) return planned(labels[key as keyof typeof labels])
      if (!credential) return missing("No credential selected")
      // Export copies the credential out of the vault; the demo only says where it would go.
      if (key === "x") return demo(`Exported ${credential.name} to ./credentials`, {})
      const verb = key === "g" ? "Generated" : key === "r" ? "Renewed" : "Uploaded"
      const expiresAt = credential.expiresAt === undefined ? undefined : deck.now + 365 * 24 * 60 * 60 * 1_000
      return demo(`${verb} ${credential.name}`, {
        credentials: deck.credentials.map((entry) =>
          entry === credential ? { ...entry, state: "ok", expiresAt } : entry,
        ),
      })
    }
    case "devices": {
      const device = deck.devices[selected]
      if (key === "a") {
        if (!deck.demo) return planned("Adding devices by QR code")
        const id = demoId("demo-device", deck.devices)
        const inventory = deck.deviceInventory
        return demo(`Added ${id}`, {
          devices: [
            ...deck.devices,
            {
              id,
              os: "android",
              name: id,
              model: "Android test device",
              udid: "",
              owner: "",
              registered: false,
              inProfile: false,
              connection: "adb wi-fi",
            },
          ],
          deviceInventory: inventory && { ...inventory, total: inventory.total + 1 },
        })
      }
      if (!["i", "l", "x"].includes(key)) break
      if (!deck.demo) {
        const labels = { i: "Installing builds", l: "Launching apps", x: "Removing devices" }
        return planned(labels[key as keyof typeof labels])
      }
      if (!device) return missing("No device selected")
      if (key === "x") {
        const devices = deck.devices.filter((entry) => entry !== device)
        const inventory = deck.deviceInventory
        return {
          ...demo(`Removed ${device.name}`, {
            devices,
            deviceInventory: inventory && {
              ...inventory,
              total: inventory.total - 1,
              registered: inventory.registered - Number(device.registered),
            },
          }),
          selected: Math.max(0, Math.min(selected, devices.length - 1)),
        }
      }
      if (key === "l")
        return device.installedBuild
          ? demo(`Launched ${device.installedBuild} on ${device.name}`)
          : missing("No build installed on this device")
      const build = deck.builds.find((entry) => entry.os === device.os && entry.state === "ok")
      if (!build) return missing("No finished build for this device")
      return demo(`Installed build #${build.id} on ${device.name}`, {
        devices: deck.devices.map((entry) =>
          entry === device ? { ...entry, installedBuild: `#${build.id} ${build.profile}` } : entry,
        ),
      })
    }
    case "runners": {
      const runner = deck.runners[selected]
      if (key === "a") {
        if (!deck.demo) return planned("Adding SSH runners")
        const id = demoId("demo-runner", deck.runners)
        return demo(`Added ${id}`, {
          runners: [
            ...deck.runners,
            {
              id,
              kind: "ssh",
              host: "builder@example.invalid",
              os: "linux",
              osVersion: "",
              cores: 0,
              online: false,
              busy: 0,
            },
          ],
        })
      }
      if (!["c", "w", "x"].includes(key)) break
      if (!deck.demo) {
        const labels = { c: "Checking toolchains", w: "Wiping runner caches", x: "Removing runners" }
        return planned(labels[key as keyof typeof labels])
      }
      if (!runner) return missing("No runner selected")
      if (key === "x") {
        const runners = deck.runners.filter((entry) => entry !== runner)
        return {
          ...demo(`Removed ${runner.id}`, { runners }),
          selected: Math.max(0, Math.min(selected, runners.length - 1)),
        }
      }
      if (key === "w")
        return demo(`Wiped ${runner.id} cache`, {
          runners: deck.runners.map((entry) => (entry === runner ? { ...entry, cacheBytes: 0 } : entry)),
        })
      return demo(`Checked ${runner.id}: Xcode ${runner.xcode ?? "unavailable"}, JDK ${runner.jdk ?? "unavailable"}`)
    }
  }
}

function demoId(prefix: string, entries: readonly { id: string }[]): string {
  let index = 1
  while (entries.some(({ id }) => id === `${prefix}-${index}`)) index++
  return `${prefix}-${index}`
}
