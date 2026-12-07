import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"
import { type ReactNode, useState } from "react"
import type { Deck } from "../../core/model"
import { pickedByDefault } from "../../core/releasenotes"
import { buildStatusLabel, paneInnerWidth, versionLabel } from "../format"
import { AgentSessionScreen, type ApprovalDecision, agentSessionHints } from "../screens/AgentSession"
import { AgentsScreen, agentsHints } from "../screens/Agents"
import { BuildFailedScreen, buildFailedHints, lastGoodBuild } from "../screens/BuildFailed"
import { BuildLogScreen, buildLogHints } from "../screens/BuildLog"
import { BuildsScreen, buildsHints } from "../screens/Builds"
import { ConfigScreen, configHints } from "../screens/Config"
import { CredentialsScreen, credentialsHints } from "../screens/Credentials"
import { DevicesScreen, devicesHints } from "../screens/Devices"
import { EnvScreen, envHints, envRows } from "../screens/Env"
import { type FirstRunChoice, FirstRunScreen, firstRunHints, setupOptions } from "../screens/FirstRun"
import { KeysOverlay, keysOverlayHints } from "../screens/KeysOverlay"
import { NewBuildScreen, newBuildHints } from "../screens/NewBuild"
import { initialNewBuild, moveNewBuild, type NewBuildState } from "../screens/newBuildState"
import { PublishBlockedScreen, publishBlockedHints } from "../screens/PublishBlocked"
import { ReleaseNotesScreen, releaseNotesHints } from "../screens/ReleaseNotes"
import { RunnersScreen, runnersHints } from "../screens/Runners"
import { activeSubmissionCount, SubmitScreen, submitHints } from "../screens/Submit"
import { UpdatesScreen, updatesHints } from "../screens/Updates"
import { layout } from "../theme"
import { CompactShell } from "./CompactShell"
import { type Hint, Shell, type ShellProps } from "./Shell"
import { SECTIONS, type SectionId, sectionByKey } from "./sections"

export interface AppProps {
  deck: Deck
  initialSection?: SectionId
  firstRun?: boolean
  onFirstRunContinue?: (choice: FirstRunChoice) => Promise<Deck>
}

/** A screen opened on top of a section (enter, n, …); esc closes it. */
type Page =
  | { kind: "agentSession"; agentId: string; sessionId?: string }
  | { kind: "build"; id: number }
  | { kind: "newBuild"; state: NewBuildState }
  | { kind: "releaseNotes" }
  | { kind: "publishBlocked"; publish: NonNullable<Deck["pendingPublish"]> }

interface View {
  node: ReactNode
  hints: readonly Hint[]
  /** Rows the cursor can move over */
  rows: number
}

/** The interactive deck: sidebar navigation, per-section cursor, and the screen for each section. */
export function App({ deck: initialDeck, initialSection = "builds", firstRun = false, onFirstRunContinue }: AppProps) {
  const [configuredDeck, setConfiguredDeck] = useState<Deck>()
  const deck = configuredDeck ?? initialDeck
  const [setupDone, setSetupDone] = useState(false)
  const [setupSelected, setSetupSelected] = useState(0)
  const [setupBusy, setSetupBusy] = useState(false)
  const [setupError, setSetupError] = useState<string>()
  const [decisions, setDecisions] = useState(() => new Map<string, ApprovalDecision>())
  const inSetup = firstRun && !setupDone
  const setupChoices = setupOptions(deck)
  const renderer = useRenderer()
  const { width } = useTerminalDimensions()
  const [section, setSection] = useState<SectionId>(initialSection)
  const [cursor, setCursor] = useState<Partial<Record<SectionId, number>>>({})
  const [page, setPage] = useState<Page | null>(null)
  const [showKeys, setShowKeys] = useState(false)
  const [envProfile, setEnvProfile] = useState<string | null>(() =>
    deck.profiles.includes("production") ? "production" : (deck.profiles[0] ?? null),
  )
  const sel = cursor[section] ?? 0

  const pending = deck.approvals.filter((approval) => !decisions.has(approval.id))
  const agentId = page?.kind === "agentSession" ? page.agentId : deck.agents[sel]?.id
  const sessionApproval =
    page?.kind === "agentSession" && page.sessionId
      ? pending.find((approval) => approval.agentId === page.agentId && approval.sessionId === page.sessionId)
      : undefined
  const view = page ? pageView(page, deck, width, decisions) : viewFor(section, deck, sel, width, envProfile, pending)

  useKeyboard((key) => {
    if (key.name === "q" || (key.ctrl && key.name === "c")) {
      renderer.destroy()
      return
    }
    const enter = key.name === "return" || key.name === "enter"
    if (inSetup) {
      if (setupBusy) return
      if (key.name === "up" || key.name === "down") {
        const step = key.name === "up" ? -1 : 1
        setSetupSelected((index) => Math.min(setupChoices.length - 1, Math.max(0, index + step)))
      }
      const choice = setupChoices[setupSelected]?.id
      if (enter && choice) {
        if (choice === "skip" || !onFirstRunContinue) return setSetupDone(true)
        setSetupBusy(true)
        setSetupError(undefined)
        void onFirstRunContinue(choice).then(
          (nextDeck) => {
            setConfiguredDeck(nextDeck)
            setEnvProfile(nextDeck.profiles.includes("production") ? "production" : (nextDeck.profiles[0] ?? null))
            setSetupDone(true)
          },
          () => {
            setSetupError("Could not write shipdeck.json. Choose Start fresh or Skip to continue.")
            setSetupBusy(false)
          },
        )
      }
      return
    }
    const question = key.name === "?" || key.sequence === "?"
    if (showKeys) {
      if (question || key.name === "escape") setShowKeys(false)
      return
    }
    if (question) return setShowKeys(true)
    if (section === "agents" && (key.name === "y" || key.name === "n")) {
      const approval = page ? sessionApproval : pending.find((entry) => entry.agentId === agentId)
      if (deck.demo && approval) {
        const decision = key.name === "y" ? "approved" : "denied"
        setDecisions((previous) =>
          previous.has(approval.id) ? previous : new Map(previous).set(approval.id, decision),
        )
      }
      return
    }
    if (page) {
      if (key.name === "escape") return setPage(null)
      if (page.kind === "newBuild" && ["up", "down", "left", "right"].includes(key.name)) {
        const dir = key.name as "up" | "down" | "left" | "right"
        return setPage({ kind: "newBuild", state: moveNewBuild(page.state, deck, dir) })
      }
      return
    }
    const jump = sectionByKey(key.name)
    if (jump) return setSection(jump)
    if (section === "agents" && enter && agentId) {
      const approval = pending.find((entry) => entry.agentId === agentId)
      const session =
        deck.sessions.find((entry) => entry.agentId === agentId && entry.id === approval?.sessionId) ??
        selectedSession(deck, agentId)
      return setPage({ kind: "agentSession", agentId, sessionId: session?.id })
    }
    if (section === "submit" && key.name === "w") return setPage({ kind: "releaseNotes" })
    if (section === "updates" && key.name === "p" && deck.pendingPublish) {
      return setPage({ kind: "publishBlocked", publish: deck.pendingPublish })
    }
    if (section === "env" && (key.name === "left" || key.name === "right")) {
      const profiles = [...deck.profiles, null]
      const index = profiles.indexOf(envProfile)
      const step = key.name === "left" ? -1 : 1
      setEnvProfile(profiles[(index + step + profiles.length) % profiles.length] ?? null)
      return setCursor((c) => ({ ...c, env: 0 }))
    }
    if (section === "builds") {
      if (key.name === "n") return setPage({ kind: "newBuild", state: initialNewBuild(deck) })
      const build = deck.builds[sel]
      if (enter && build) return setPage({ kind: "build", id: build.id })
    }
    if (key.name === "up" || key.name === "k") return setCursor((c) => ({ ...c, [section]: Math.max(0, sel - 1) }))
    if (key.name === "down" || key.name === "j")
      return setCursor((c) => ({ ...c, [section]: Math.min(Math.max(0, view.rows - 1), sel + 1) }))
    if (key.name === "tab") {
      const i = SECTIONS.findIndex((s) => s.id === section)
      const next = SECTIONS[(i + (key.shift ? SECTIONS.length - 1 : 1)) % SECTIONS.length]
      if (next) setSection(next.id)
    }
  })

  if (inSetup) {
    return (
      <Shell mode="setup" section={section} counts={{}} hints={firstRunHints}>
        <FirstRunScreen deck={deck} selected={setupSelected} width={Math.max(0, width - 8)} error={setupError} />
      </Shell>
    )
  }
  const counts = sidebarCounts(deck)
  if (deck.demo && section === "agents") {
    delete counts.credentials
    delete counts.env
  }
  const hintBar = showKeys ? keysOverlayHints : view.hints
  const overlay = showKeys ? <KeysOverlay width={Math.max(6, width - (width < layout.compactBelow ? 2 : 8))} /> : null
  if (width < layout.compactBelow) {
    const running = deck.builds.filter((b) => b.state === "running").length
    return (
      <CompactShell
        section={section}
        projectLine={`${deck.project.displayPath.split("/").pop()} · ${deck.project.version} (${deck.project.buildNumber})`}
        running={running}
        hints={
          showKeys || section === "submit" || section === "updates" || section === "agents"
            ? hintBar
            : [
                ["1-9", "Section"],
                ["n", "New"],
                ["enter", "Logs"],
                ["r", "Retry"],
                ["?", "More"],
              ]
        }
        overlay={overlay}
      >
        {view.node}
      </CompactShell>
    )
  }
  return (
    <Shell section={section} counts={counts} hints={hintBar} overlay={overlay}>
      {view.node}
    </Shell>
  )
}

/** Sidebar counts: things that need attention or are running (Doop: Builds (1), Agents (3), Runners (2)). */
export function sidebarCounts(deck: Deck): ShellProps["counts"] {
  const counts: ShellProps["counts"] = {}
  const running = deck.builds.filter((b) => b.state === "running").length
  if (running) counts.builds = running
  const active = activeSubmissionCount(deck.submissions)
  if (active) counts.submit = active
  if (deck.agents.length) counts.agents = deck.agents.length
  const online = deck.runners.filter((r) => r.online).length
  if (online) counts.runners = online
  if (deck.credentials.some((credential) => credential.state !== "ok")) counts.credentials = "!"
  const env = deck.env.reduce(
    (sum, entry) => sum + Object.values(entry.values).filter((value) => value !== null).length,
    0,
  )
  if (env) counts.env = env
  const devices = deck.deviceInventory?.total ?? deck.devices.length
  if (devices) counts.devices = devices
  return counts
}

function viewFor(
  section: SectionId,
  deck: Deck,
  sel: number,
  width: number,
  envProfile: string | null,
  pending: Deck["approvals"],
): View {
  const inner = Math.max(0, width < layout.compactBelow ? width - 8 : paneInnerWidth(width))
  switch (section) {
    case "builds":
      return {
        node: <BuildsScreen deck={deck} selected={sel} cols={width} />,
        hints: buildsHints,
        rows: deck.builds.length,
      }
    case "submit":
      return {
        node: (
          <SubmitScreen
            submissions={deck.submissions}
            accounts={deck.storeAccounts ?? deck.credentials.filter((c) => c.kind === "store-key")}
            selected={sel}
            width={inner}
            now={deck.now}
          />
        ),
        hints: submitHints,
        rows: deck.submissions.length,
      }
    case "updates":
      return {
        node: (
          <UpdatesScreen channels={deck.channels} updates={deck.updates} selected={sel} width={inner} now={deck.now} />
        ),
        hints: updatesHints,
        rows: deck.channels.length,
      }
    case "agents":
      return {
        node: <AgentsScreen agents={deck.agents} approvals={pending} selected={sel} width={inner} />,
        hints: agentsHints,
        rows: deck.agents.length,
      }
    case "runners":
      return {
        node: (
          <RunnersScreen
            runners={deck.runners}
            builds={deck.builds}
            selected={sel}
            width={paneInnerWidth(width)}
            now={deck.now}
          />
        ),
        hints: runnersHints,
        rows: deck.runners.length,
      }
    case "credentials":
      return {
        node: <CredentialsScreen credentials={deck.credentials} selected={sel} width={inner} now={deck.now} />,
        hints: credentialsHints,
        rows: deck.credentials.length,
      }
    case "devices":
      return {
        node: <DevicesScreen devices={deck.devices} inventory={deck.deviceInventory} selected={sel} width={inner} />,
        hints: devicesHints,
        rows: deck.devices.length,
      }
    case "env":
      return {
        node: <EnvScreen env={deck.env} profiles={deck.profiles} profile={envProfile} selected={sel} width={inner} />,
        hints: envHints,
        rows: envRows(deck.env, envProfile).length,
      }
    case "config":
      return {
        node: <ConfigScreen config={deck.config} selected={sel} width={inner} />,
        hints: configHints,
        rows: deck.config.filter((entry) => entry.scope !== "machine").length,
      }
  }
}

function selectedSession(deck: Deck, agentId: string) {
  const sessions = deck.sessions.filter((session) => session.agentId === agentId)
  return sessions.reduce<(typeof sessions)[number] | undefined>(
    (latest, session) => (!latest || session.startedAt > latest.startedAt ? session : latest),
    undefined,
  )
}

function pageView(page: Page, deck: Deck, width: number, decisions: ReadonlyMap<string, ApprovalDecision>): View {
  const inner = Math.max(0, width < layout.compactBelow ? width - 8 : paneInnerWidth(width))
  if (page.kind === "newBuild") {
    return { node: <NewBuildScreen deck={deck} state={page.state} width={inner} />, hints: newBuildHints, rows: 0 }
  }
  if (page.kind === "releaseNotes") {
    const notes = deck.releaseNotes
    const commits = notes?.commits ?? []
    return {
      node: (
        <ReleaseNotesScreen
          version={deck.project.version}
          since={notes?.since}
          commits={commits}
          picked={new Set(commits.filter(pickedByDefault).map((commit) => commit.sha))}
          selected={0}
          text={notes?.text ?? ""}
          language={notes?.language ?? "en-US"}
          width={inner}
        />
      ),
      hints: releaseNotesHints,
      rows: 0,
    }
  }
  if (page.kind === "publishBlocked") {
    return {
      node: <PublishBlockedScreen publish={page.publish} width={inner} />,
      hints: publishBlockedHints,
      rows: 0,
    }
  }
  if (page.kind === "agentSession") {
    const agent = deck.agents.find((entry) => entry.id === page.agentId)
    if (!agent) return { node: null, hints: [["esc", "Back"]], rows: 0 }
    const session = deck.sessions.find((entry) => entry.agentId === agent.id && entry.id === page.sessionId)
    const build = session && deck.builds.find((entry) => entry.sessionId === session.id)
    const runner = deck.runners.find((entry) => entry.id === build?.runner)
    const approvals = session
      ? deck.approvals.filter((entry) => entry.agentId === agent.id && entry.sessionId === session.id)
      : []
    const approval = approvals.find((entry) => !decisions.has(entry.id)) ?? approvals[0]
    return {
      node: (
        <AgentSessionScreen
          agent={agent}
          session={session}
          build={build}
          runner={runner}
          approval={approval}
          decision={approval && decisions.get(approval.id)}
          width={inner}
        />
      ),
      hints: agentSessionHints,
      rows: 0,
    }
  }
  const build = deck.builds.find((b) => b.id === page.id)
  if (!build) return { node: null, hints: [["esc", "Back"]], rows: 0 }
  const log = deck.logs[build.id] ?? []
  if (build.state === "failed") {
    return {
      node: <BuildFailedScreen build={build} log={log} width={inner} />,
      hints: buildFailedHints(lastGoodBuild(build, deck.builds)),
      rows: 0,
    }
  }
  return {
    node: <BuildLogScreen build={build} log={log} now={deck.now} width={inner} />,
    hints: buildLogHints,
    rows: 0,
  }
}

// Re-exported for the headless list command so both views agree on wording.
export { buildStatusLabel, versionLabel }
