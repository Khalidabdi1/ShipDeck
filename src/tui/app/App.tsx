import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"
import { type ReactNode, useState } from "react"
import type { Deck } from "../../core/model"
import { pickedByDefault } from "../../core/releasenotes"
import { type Focus, FocusContext, stepCursor } from "../focus"
import { buildStatusLabel, paneInnerWidth, versionLabel } from "../format"
import { AgentSessionScreen, type ApprovalDecision, agentSessionHints } from "../screens/AgentSession"
import { AgentsScreen, agentsHints, permissionOrder } from "../screens/Agents"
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
import { RunnersScreen, runnersHints, toolchainChecks } from "../screens/Runners"
import { activeSubmissionCount, SubmitScreen, submitHints } from "../screens/Submit"
import { channelHistory, UpdatesScreen, updatesHints } from "../screens/Updates"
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
  /** Rows the cursor can move over in each list, top pane first (see stepCursor) */
  zones: number[]
}

/** A section's cursor: the row in the top list, and where it is when it moved into a lower pane. */
interface Cursor {
  top: number
  zone: number
  lower: number
}

const HOME: Cursor = { top: 0, zone: 0, lower: 0 }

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
  const [cursors, setCursors] = useState<Partial<Record<SectionId, Cursor>>>({})
  /** torlink's two regions: ← / esc / tab go to the sidebar, → / enter / tab come back. */
  const [region, setRegion] = useState<Focus["region"]>("content")
  const [page, setPage] = useState<Page | null>(null)
  const [showKeys, setShowKeys] = useState(false)
  const [envProfile, setEnvProfile] = useState<string | null>(() =>
    deck.profiles.includes("production") ? "production" : (deck.profiles[0] ?? null),
  )
  const cursor = cursors[section] ?? HOME
  const sel = cursor.top
  const lower = cursor.zone > 0 ? cursor.lower : -1
  const setCursor = (next: Cursor) => setCursors((all) => ({ ...all, [section]: next }))
  const goSection = (next: SectionId) => setSection(next)

  const pending = deck.approvals.filter((approval) => !decisions.has(approval.id))
  const agentId = page?.kind === "agentSession" ? page.agentId : deck.agents[sel]?.id
  const sessionApproval =
    page?.kind === "agentSession" && page.sessionId
      ? pending.find((approval) => approval.agentId === page.agentId && approval.sessionId === page.sessionId)
      : undefined
  const view = page
    ? pageView(page, deck, width, decisions)
    : viewFor(section, deck, sel, lower, width, envProfile, pending)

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
    const up = key.name === "up" || key.name === "k"
    const down = key.name === "down" || key.name === "j"
    const left = key.name === "left" || key.name === "h"
    const right = key.name === "right" || key.name === "l"
    if (page) {
      if (page.kind === "newBuild" && ["up", "down", "left", "right"].includes(key.name)) {
        const dir = key.name as "up" | "down" | "left" | "right"
        return setPage({ kind: "newBuild", state: moveNewBuild(page.state, deck, dir) })
      }
      // Pages without columns go back with ← as well, like leaving torlink's detail view.
      if (key.name === "escape" || (left && page.kind !== "newBuild")) return setPage(null)
      return
    }
    const jump = sectionByKey(key.name)
    if (jump) {
      goSection(jump)
      return setRegion("content")
    }
    if (region === "sidebar") {
      if (up || down) {
        const i = SECTIONS.findIndex((s) => s.id === section)
        const next = SECTIONS[(i + (up ? -1 : 1) + SECTIONS.length) % SECTIONS.length]
        if (next) goSection(next.id)
        return
      }
      if (right || enter || key.name === "tab") return setRegion("content")
      if (key.name === "escape") return
    } else {
      if (key.name === "escape") return setRegion("sidebar")
      // tab: next pane (Doop frame 10): the lists top to bottom, then back to the sidebar.
      if (key.name === "tab") {
        const next = key.shift ? -1 : view.zones.findIndex((rows, zone) => zone > cursor.zone && rows > 0)
        if (next > 0) return setCursor({ top: cursor.top, zone: next, lower: 0 })
        if (cursor.zone > 0) setCursor({ ...cursor, zone: 0 })
        return setRegion("sidebar")
      }
      // Env keeps ←→ for its profiles (Doop frame 13); h still goes to the sidebar.
      if (section === "env" && (key.name === "left" || key.name === "right")) {
        const profiles = [...deck.profiles, null]
        const index = profiles.indexOf(envProfile)
        const step = key.name === "left" ? -1 : 1
        setEnvProfile(profiles[(index + step + profiles.length) % profiles.length] ?? null)
        return setCursor(HOME)
      }
      if (left) return setRegion("sidebar")
      if (up || down) {
        const at = cursor.zone === 0 ? { zone: 0, row: cursor.top } : { zone: cursor.zone, row: cursor.lower }
        const next = stepCursor(view.zones, at, up ? -1 : 1)
        return setCursor(
          next.zone === 0
            ? { top: next.row, zone: 0, lower: 0 }
            : { top: cursor.top, zone: next.zone, lower: next.row },
        )
      }
    }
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
    if (section === "builds") {
      if (key.name === "n") return setPage({ kind: "newBuild", state: initialNewBuild(deck) })
      const build = deck.builds[sel]
      if (enter && build) return setPage({ kind: "build", id: build.id })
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
  const focus: Focus = page ? { region: "content", zone: 0 } : { region, zone: cursor.zone }
  const overlay = showKeys ? <KeysOverlay width={Math.max(6, width - (width < layout.compactBelow ? 2 : 8))} /> : null
  if (width < layout.compactBelow) {
    const running = deck.builds.filter((b) => b.state === "running").length
    return (
      <FocusContext.Provider value={focus}>
        <CompactShell
          section={section}
          sidebarFocused={region === "sidebar" && !page}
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
      </FocusContext.Provider>
    )
  }
  return (
    <FocusContext.Provider value={focus}>
      <Shell
        section={section}
        counts={counts}
        hints={hintBar}
        overlay={overlay}
        sidebarFocused={region === "sidebar" && !page}
      >
        {view.node}
      </Shell>
    </FocusContext.Provider>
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
  lower: number,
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
        zones: [deck.builds.length],
      }
    case "submit": {
      const accounts = deck.storeAccounts ?? deck.credentials.filter((c) => c.kind === "store-key")
      return {
        node: (
          <SubmitScreen
            submissions={deck.submissions}
            accounts={accounts}
            selected={sel}
            lowerSelected={lower}
            width={inner}
            now={deck.now}
          />
        ),
        hints: submitHints,
        zones: [deck.submissions.length, accounts.length],
      }
    }
    case "updates":
      return {
        node: (
          <UpdatesScreen
            channels={deck.channels}
            updates={deck.updates}
            selected={sel}
            lowerSelected={lower}
            width={inner}
            now={deck.now}
          />
        ),
        hints: updatesHints,
        zones: [deck.channels.length, channelHistory(deck.channels[sel], deck.updates).length],
      }
    case "agents":
      return {
        node: (
          <AgentsScreen agents={deck.agents} approvals={pending} selected={sel} lowerSelected={lower} width={inner} />
        ),
        hints: agentsHints,
        zones: [deck.agents.length, deck.agents[sel] ? permissionOrder.length : 0],
      }
    case "runners":
      return {
        node: (
          <RunnersScreen
            runners={deck.runners}
            builds={deck.builds}
            selected={sel}
            lowerSelected={lower}
            width={paneInnerWidth(width)}
            now={deck.now}
          />
        ),
        hints: runnersHints,
        zones: [deck.runners.length, runnerChecks(deck.runners[sel])],
      }
    case "credentials":
      return {
        node: <CredentialsScreen credentials={deck.credentials} selected={sel} width={inner} now={deck.now} />,
        hints: credentialsHints,
        zones: [deck.credentials.length],
      }
    case "devices":
      return {
        node: <DevicesScreen devices={deck.devices} inventory={deck.deviceInventory} selected={sel} width={inner} />,
        hints: devicesHints,
        zones: [deck.devices.length],
      }
    case "env":
      return {
        node: <EnvScreen env={deck.env} profiles={deck.profiles} profile={envProfile} selected={sel} width={inner} />,
        hints: envHints,
        zones: [envRows(deck.env, envProfile).length],
      }
    case "config":
      return {
        node: <ConfigScreen config={deck.config} selected={sel} lowerSelected={lower} width={inner} />,
        hints: configHints,
        zones: [
          deck.config.filter((entry) => entry.scope !== "machine").length,
          deck.config.filter((entry) => entry.scope === "machine").length,
        ],
      }
  }
}

/** An offline runner shows a message instead of checks, so there is nothing to move into. */
function runnerChecks(runner: Deck["runners"][number] | undefined): number {
  return runner?.online ? toolchainChecks(runner).length : 0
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
    return { node: <NewBuildScreen deck={deck} state={page.state} width={inner} />, hints: newBuildHints, zones: [] }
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
      zones: [],
    }
  }
  if (page.kind === "publishBlocked") {
    return {
      node: <PublishBlockedScreen publish={page.publish} width={inner} />,
      hints: publishBlockedHints,
      zones: [],
    }
  }
  if (page.kind === "agentSession") {
    const agent = deck.agents.find((entry) => entry.id === page.agentId)
    if (!agent) return { node: null, hints: [["esc", "Back"]], zones: [] }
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
      zones: [],
    }
  }
  const build = deck.builds.find((b) => b.id === page.id)
  if (!build) return { node: null, hints: [["esc", "Back"]], zones: [] }
  const log = deck.logs[build.id] ?? []
  if (build.state === "failed") {
    return {
      node: <BuildFailedScreen build={build} log={log} width={inner} />,
      hints: buildFailedHints(lastGoodBuild(build, deck.builds)),
      zones: [],
    }
  }
  return {
    node: <BuildLogScreen build={build} log={log} now={deck.now} width={inner} />,
    hints: buildLogHints,
    zones: [],
  }
}

// Re-exported for the headless list command so both views agree on wording.
export { buildStatusLabel, versionLabel }
