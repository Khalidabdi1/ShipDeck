import { join } from "node:path"
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { ZodError } from "zod"
import { readConfig } from "../../core/config"
import { probeLocalRunner } from "../../core/deck"
import { toolchainOrder } from "../../core/frameworks/capability"
import {
  type Actor,
  type Agent,
  type Build,
  type Credential,
  type Deck,
  type Device,
  frameworkSupportsUpdates,
  type LogLine,
  type Submission,
  type Update,
} from "../../core/model"
import { pickedByDefault, storeText } from "../../core/releasenotes"
import { canSubmitBuild, submissionTarget } from "../../core/submit"
import type { PublishResult } from "../../core/updates/workflow"
import { copyToClipboard } from "../clipboard"
import { type Focus, FocusContext, stepCursor } from "../focus"
import { buildStatusLabel, paneInnerWidth, versionLabel } from "../format"
import { AgentSessionScreen, type ApprovalDecision, agentSessionHints } from "../screens/AgentSession"
import { AgentsScreen, agentsHints, permissionLabel, permissionOrder } from "../screens/Agents"
import { BuildFailedScreen, buildFailedHints, lastGoodBuild } from "../screens/BuildFailed"
import { BuildLogScreen, buildLogHints } from "../screens/BuildLog"
import { BuildsScreen, buildsHints } from "../screens/Builds"
import { ConfigScreen, configHints } from "../screens/Config"
import { CredentialsScreen, credentialsHints } from "../screens/Credentials"
import { DevicesScreen, devicesHints } from "../screens/Devices"
import { type EnvReveal, EnvScreen, envHints, envRows, isSecretInProfile } from "../screens/Env"
import {
  type FirstRunChoice,
  FirstRunScreen,
  firstRunHints,
  frameworkOverrideHint,
  setupOptions,
} from "../screens/FirstRun"
import { KeysOverlay, keysOverlayHints } from "../screens/KeysOverlay"
import { NewBuildScreen, newBuildHints } from "../screens/NewBuild"
import { initialNewBuild, moveNewBuild, type NewBuildState, newBuildCommand } from "../screens/newBuildState"
import { PublishBlockedScreen, publishBlockedHints } from "../screens/PublishBlocked"
import { ReleaseNotesScreen, releaseNotesHints } from "../screens/ReleaseNotes"
import { RunnersScreen, runnersHints } from "../screens/Runners"
import { activeSubmissionCount, SubmitScreen, submitHints } from "../screens/Submit"
import { channelHistory, UpdatesScreen, updatesExpoOnlyHints, updatesHints } from "../screens/Updates"
import { color, layout } from "../theme"
import { nextChoice, permissionAfter, rolloutAfter, sectionAction, startBuild, unavailable } from "./actions"
import { CompactShell } from "./CompactShell"
import { keyName } from "./keys"
import { type Flash, type Hint, Shell, type ShellProps } from "./Shell"
import { SECTIONS, type SectionId, sectionByKey } from "./sections"

export interface AppProps {
  deck: Deck
  initialSection?: SectionId
  firstRun?: boolean
  openEditor?: (path: string) => Promise<void>
  onReload?: (buildsOnly?: boolean) => Promise<Deck>
  onStartBuild?: (choice: NewBuildState) => Promise<void> | Promise<readonly Build[] | undefined>
  onCancelBuild?: (id: number) => boolean
  onLoadDevices?: () => Promise<Device[]>
  onAddDevice?: (name: string, udid: string) => Promise<Device[]>
  onIosSigning?: (action: "generate" | "renew", bundleId: string, internal: boolean) => Promise<void>
  onImportKeystore?: (path: string, alias: string) => Promise<void>
  onExportCredential?: (row: Credential, directory: string) => Promise<void>
  submissionBuilds?: () => Build[]
  onSubmitBuild?: (
    build: Build,
    target: Submission["store"],
    track: string,
    rollout: number | undefined,
    approvedBy: Actor,
  ) => Promise<Submission>
  onSetEnv?: (profile: string, name: string, value: string, secret: boolean) => Promise<void>
  onDeleteEnv?: (profile: string, name: string) => Promise<void>
  onPullEnv?: (profile: string) => Promise<string>
  onRevealEnv?: (profile: string, name: string) => Promise<string | undefined>
  onPublishUpdate?: (channel: string) => Promise<PublishResult>
  onUpdateRollout?: (channel: string, percent: number) => Promise<void>
  onRollbackUpdate?: (channel: string) => Promise<Update>
  onPauseAgent?: (agentId: string, paused: boolean) => Agent | undefined
  /** Record a person's answer to an agent's request; false if it expired or was already answered. */
  onResolveApproval?: (approvalId: string, decision: "approved" | "denied") => boolean
  /** Fresh approvals from the store: agents ask while the deck is open. */
  onLoadApprovals?: () => Deck["approvals"]
  readBuildLog?: (id: number, full: boolean) => LogLine[]
  schedule?: typeof scheduleTimeout
  onFirstRunContinue?: (choice: FirstRunChoice) => Promise<Deck>
}

/** A screen opened on top of a section (enter, n, …); esc closes it. */
type Page =
  | { kind: "agentSession"; agentId: string; sessionId?: string }
  | {
      kind: "build"
      id: number
      fullLog?: LogLine[]
      frozenLog?: LogLine[]
      highlighted?: number
      errorLog?: LogLine[]
    }
  | { kind: "newBuild"; state: NewBuildState }
  | { kind: "releaseNotes"; selected: number; picked: ReadonlySet<string>; text: string; language: string }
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

const FLASH_DURATION = 4_000
const REVEAL_DURATION = 10_000
const LANGUAGES = ["en-US", "en-GB", "de-DE", "fr-FR", "ja"]

function scheduleTimeout(callback: () => void, ms: number): () => void {
  const id = setTimeout(callback, ms)
  return () => clearTimeout(id)
}

type EnvDraft = { profile: string; name: string; value: string; secret: boolean; field: "name" | "value" }

type LinePrompt = { label: string; value: string; confirm: (value: string) => void }
const PLAY_TRACKS = ["internal", "alpha", "beta", "production"]
type SubmissionDraft = { builds: Build[]; selected: number; track: string; rollout: number }

function printable(char: string): boolean {
  const code = char.charCodeAt(0)
  return code >= 32 && (code < 127 || code >= 160)
}

const HOME: Cursor = { top: 0, zone: 0, lower: 0 }

/** The interactive deck: sidebar navigation, per-section cursor, and the screen for each section. */
export function App({
  deck: initialDeck,
  initialSection = "builds",
  firstRun = false,
  onFirstRunContinue,
  openEditor,
  onReload,
  onStartBuild,
  onCancelBuild,
  onLoadDevices,
  onAddDevice,
  onIosSigning,
  onImportKeystore,
  onExportCredential,
  submissionBuilds,
  onSubmitBuild,
  onPauseAgent,
  onResolveApproval,
  onLoadApprovals,
  onSetEnv,
  onDeleteEnv,
  onPullEnv,
  onRevealEnv,
  onPublishUpdate,
  onUpdateRollout,
  onRollbackUpdate,
  readBuildLog,
  schedule = scheduleTimeout,
}: AppProps) {
  const [configuredDeck, setConfiguredDeck] = useState<Deck>()
  const snapshot = configuredDeck ?? initialDeck
  const [setupDone, setSetupDone] = useState(false)
  const [setupSelected, setSetupSelected] = useState(0)
  const [setupBusy, setSetupBusy] = useState(false)
  const [setupError, setSetupError] = useState<string>()
  const [decisions, setDecisions] = useState(() => new Map<string, ApprovalDecision>())
  const inSetup = firstRun && !setupDone
  const setupChoices = setupOptions(snapshot)
  const renderer = useRenderer()
  const { width, height } = useTerminalDimensions()
  const [section, setSection] = useState<SectionId>(initialSection)
  const [cursors, setCursors] = useState<Partial<Record<SectionId, Cursor>>>({})
  /** torlink's two regions: ← / esc / tab go to the sidebar, → / enter / tab come back. */
  const [region, setRegion] = useState<Focus["region"]>("content")
  const [page, setPage] = useState<Page | null>(null)
  const [showKeys, setShowKeys] = useState(false)
  const [flash, setFlash] = useState<Flash & { revokeAgentId?: string }>()
  const [reveal, setReveal] = useState<EnvReveal>()
  const [envDraft, setEnvDraft] = useState<EnvDraft>()
  const [linePrompt, setLinePrompt] = useState<LinePrompt>()
  const [submissionDraft, setSubmissionDraft] = useState<SubmissionDraft>()
  const [submitting, setSubmitting] = useState(false)
  const [liveDevices, setLiveDevices] = useState<Device[]>()
  useEffect(() => {
    if (section !== "devices" || inSetup || initialDeck.demo || !onLoadDevices) return
    let active = true
    void onLoadDevices().then(
      (devices) => {
        if (active) setLiveDevices(devices)
      },
      () => {
        if (active) setFlash({ tone: "err", text: "Could not load App Store Connect devices" })
      },
    )
    return () => {
      active = false
    }
  }, [section, inSetup, initialDeck, onLoadDevices])
  const deck = liveDevices ? { ...snapshot, devices: liveDevices } : snapshot
  const changingProject = useRef(false)
  const keyCount = useRef(0)
  const editing = useRef(false)
  const startingBuild = useRef(false)
  useEffect(() => flash && schedule(() => setFlash(undefined), FLASH_DURATION), [flash, schedule])
  useEffect(() => reveal && schedule(() => setReveal(undefined), REVEAL_DURATION), [reveal, schedule])
  const [envProfile, setEnvProfile] = useState<string | null>(() =>
    snapshot.profiles.includes("production") ? "production" : (snapshot.profiles[0] ?? null),
  )
  const cursor = cursors[section] ?? HOME
  const sel = cursor.top
  const lower = cursor.zone > 0 ? cursor.lower : -1
  const setCursor = (next: Cursor) => {
    setReveal(undefined)
    setCursors((all) => ({ ...all, [section]: next }))
  }
  const goSection = (next: SectionId) => {
    setReveal(undefined)
    setSection(next)
  }

  const changeDeck = (changes: Partial<Deck>) =>
    setConfiguredDeck((previous) => ({ ...(previous ?? initialDeck), ...changes }))
  const report = (tone: Flash["tone"], text: string) => setFlash({ tone, text })
  const planned = (action: string) => setFlash(unavailable(action))
  const demoResult = (text: string) => report("ok", `${text} (demo)`)
  const newBuild = () => setPage({ kind: "newBuild", state: initialNewBuild(deck) })
  const configPath = join(deck.project.root, "shipdeck.json")

  const pauseAgent = (agent: Agent | undefined) => {
    if (!agent) return report("info", "No agent selected")
    const paused = !agent.paused
    const persist = !deck.demo && onPauseAgent
    let next: Agent | undefined = { ...agent, paused }
    if (persist) {
      try {
        next = persist(agent.id, paused)
      } catch {
        return report("err", "Could not change agent state")
      }
    }
    if (!next) return report("err", "Could not find this agent in the store")
    const updated = next
    changeDeck({ agents: deck.agents.map((entry) => (entry.id === agent.id ? updated : entry)) })
    const suffix = deck.demo ? " (demo)" : persist ? "" : " for this session"
    report("ok", `${paused ? "Paused" : "Resumed"} ${agent.name}${suffix}`)
  }

  const editConfig = async () => {
    if (!openEditor || deck.demo) return planned("Opening shipdeck.json in an editor")
    editing.current = true
    try {
      await openEditor(configPath)
      if (onReload) {
        try {
          const next = await onReload()
          setConfiguredDeck(next)
          setEnvProfile((profile) =>
            profile === null || next.profiles.includes(profile) ? profile : (next.profiles[0] ?? null),
          )
        } catch {
          return report("err", "Could not reload the project after editing shipdeck.json")
        }
      }
      report("ok", "Closed editor for shipdeck.json")
    } catch {
      report("err", "Could not open or finish editing shipdeck.json")
    } finally {
      editing.current = false
    }
  }

  const runAsyncAction = (work: () => Promise<Flash>) => {
    const at = keyCount.current
    void work().then((result) => {
      if (at === keyCount.current) setFlash(result)
    })
  }

  const runProjectAction = (work: () => Promise<Flash>) => {
    if (changingProject.current) return report("info", "A project action is already running")
    changingProject.current = true
    const at = keyCount.current
    void work()
      .then(
        (result) => {
          if (at === keyCount.current) setFlash(result)
        },
        (error: unknown) => report("err", error instanceof Error ? error.message : "Project action failed"),
      )
      .finally(() => {
        changingProject.current = false
      })
  }

  const beginSubmission = (selected?: Build) => {
    const builds = (submissionBuilds?.() ?? deck.builds).filter((build) => canSubmitBuild(build))
    const index = selected ? builds.findIndex(({ id }) => id === selected.id) : 0
    if (index < 0 || !builds.length) return report("info", "No successful build with a store artifact")
    setSubmissionDraft({ builds, selected: index, track: "internal", rollout: 100 })
    goSection("submit")
  }

  const refreshProject = async () => {
    if (onReload) setConfiguredDeck(await onReload())
  }

  const startLocalBuild = async (choice: NewBuildState) => {
    if (!onStartBuild || choice.runner !== "local") return planned("Starting builds")
    if (!choice.profile) return report("warn", "Choose a profile")
    if (startingBuild.current) return
    startingBuild.current = true
    try {
      const previousIds = new Set(deck.builds.map(({ id }) => id))
      const started = await onStartBuild(choice)
      let builds = started ?? []
      if (started) {
        setConfiguredDeck((previous) => {
          const current = previous ?? initialDeck
          const existing = new Set(current.builds.map(({ id }) => id))
          return { ...current, builds: [...started.filter(({ id }) => !existing.has(id)).reverse(), ...current.builds] }
        })
      } else if (onReload) {
        const next = await onReload(true)
        changeDeck({ builds: next.builds, logs: next.logs, now: next.now })
        builds = next.builds.filter(({ id }) => !previousIds.has(id))
      }
      setPage(null)
      setCursors((all) => ({ ...all, builds: HOME }))
      goSection("builds")
      const label = builds.map(({ id, os }) => `#${id} (${os})`).join(", ")
      const after = choice.after === "submit" ? "Submitting" : choice.after === "install" ? "Installing builds" : ""
      report("ok", `Started ${label || "build"}${after ? `. ${after} isn't available yet.` : ""}`)
    } catch (error) {
      report("err", error instanceof Error ? error.message : "Could not start the build")
    } finally {
      startingBuild.current = false
    }
  }

  const retryLocalBuild = (build: Build) =>
    startLocalBuild({ ...initialNewBuild(deck), platform: build.os, profile: build.profile, runner: build.runner })

  const hasRunningBuild = !deck.demo && deck.builds.some(({ state }) => state === "running")
  useEffect(() => {
    if ((!hasRunningBuild && !submitting) || !onReload) return
    let stopped = false
    let cancel = () => {}
    const poll = async () => {
      try {
        const next = await onReload(true)
        if (stopped) return
        setConfiguredDeck((previous) => {
          const current = previous ?? initialDeck
          const builds = next.builds
          return {
            ...current,
            builds,
            logs: next.logs,
            submissions: next.submissions,
            now: next.now,
            runners: current.runners.map((runner) => ({
              ...runner,
              busy: builds.filter((build) => build.runner === runner.id && build.state === "running").length,
            })),
          }
        })
      } catch {
        // Keep the last snapshot and retry on the next poll.
      }
      if (!stopped) cancel = schedule(() => void poll(), 1_000)
    }
    cancel = schedule(() => void poll(), 1_000)
    return () => {
      stopped = true
      cancel()
    }
  }, [hasRunningBuild, submitting, initialDeck, onReload, schedule])

  const openLog = (build: Build) => readBuildLog?.(build.id, true) ?? deck.logs[build.id] ?? []
  const liveBuildId =
    page?.kind === "build" &&
    !page.frozenLog &&
    !page.fullLog &&
    !deck.demo &&
    deck.builds.some((build) => build.id === page.id && build.state === "running")
      ? page.id
      : undefined
  useEffect(() => {
    if (liveBuildId === undefined || !readBuildLog || onReload) return
    const id = liveBuildId
    let cancel: () => void
    const refresh = () => {
      try {
        const log = readBuildLog(id, false)
        setConfiguredDeck((previous) => {
          const current = previous ?? initialDeck
          const oldLog = current.logs[id]
          // Stored lines are append-only and numbered, including when the tail is full.
          if (oldLog?.length === log.length && oldLog.at(-1)?.n === log.at(-1)?.n) return previous
          return { ...current, logs: { ...current.logs, [id]: log } }
        })
      } catch {
        // Keep the last readable tail and retry on the next poll.
      }
      cancel = schedule(refresh, 1_000)
    }
    cancel = schedule(refresh, 1_000)
    return () => cancel()
  }, [initialDeck, liveBuildId, onReload, readBuildLog, schedule])
  const pending = deck.approvals.filter(
    (approval) =>
      !decisions.has(approval.id) &&
      !approval.status &&
      (approval.expiresAt === undefined || approval.expiresAt > Date.now()),
  )
  const reloadApprovals = useCallback(() => {
    if (!onLoadApprovals) return
    try {
      const approvals = onLoadApprovals()
      setConfiguredDeck((previous) => ({ ...(previous ?? initialDeck), approvals }))
    } catch {
      // Keep the last list and retry on the next poll.
    }
  }, [initialDeck, onLoadApprovals])
  useEffect(() => {
    if (section !== "agents" || deck.demo || !onLoadApprovals) return
    let cancel: () => void
    const poll = () => {
      reloadApprovals()
      cancel = schedule(poll, 1_000)
    }
    cancel = schedule(poll, 1_000)
    return () => cancel()
  }, [section, deck.demo, onLoadApprovals, reloadApprovals, schedule])
  const agentId = page?.kind === "agentSession" ? page.agentId : deck.agents[sel]?.id
  const sessionApproval =
    page?.kind === "agentSession" && page.sessionId
      ? pending.find((approval) => approval.agentId === page.agentId && approval.sessionId === page.sessionId)
      : undefined
  const currentAgent = deck.agents.find((agent) => agent.id === agentId)
  const envFooter = envDraft && (
    <box flexDirection="row" gap={1} height={1} flexShrink={0}>
      <text fg={color.muted}>
        {envDraft.field === "name" ? "Name" : `${envDraft.name} · ${envDraft.secret ? "secret" : "public"}`}
      </text>
      <input
        key={envDraft.field}
        focused
        flexGrow={1}
        focusedBackgroundColor={color.line}
        focusedTextColor={color.ink}
        cursorColor={color.accent}
        value={
          envDraft.field === "name"
            ? envDraft.name
            : envDraft.secret
              ? "•".repeat([...envDraft.value].length)
              : envDraft.value
        }
        onInput={(value) => {
          if (envDraft.field === "name") setEnvDraft({ ...envDraft, name: value })
          else if (!envDraft.secret) setEnvDraft({ ...envDraft, value })
        }}
        onPaste={(event) => {
          if (envDraft.field !== "value" || !envDraft.secret) return
          event.preventDefault()
          const value = [...new TextDecoder().decode(event.bytes)].filter(printable).join("")
          setEnvDraft({ ...envDraft, value: envDraft.value + value })
        }}
      />
      <text fg={color.faint}>
        {envDraft.field === "value" ? "tab Kind · enter Save · esc Cancel" : "enter Next · esc Cancel"}
      </text>
    </box>
  )
  const submitCandidate = submissionDraft?.builds[submissionDraft.selected]
  const actionFooter = linePrompt ? (
    <box flexDirection="row" gap={1} height={1} flexShrink={0}>
      <text fg={color.muted}>{linePrompt.label}</text>
      <input
        focused
        flexGrow={1}
        focusedBackgroundColor={color.line}
        focusedTextColor={color.ink}
        cursorColor={color.accent}
        value={linePrompt.value}
        onInput={(value) => setLinePrompt({ ...linePrompt, value })}
      />
      <text fg={color.faint}>enter Confirm · esc Cancel</text>
    </box>
  ) : submissionDraft && submitCandidate ? (
    <text fg={color.accent} flexShrink={0}>
      {`Build #${submitCandidate.id} · ${submitCandidate.version} · ${
        submitCandidate.os === "ios"
          ? "App Store Connect · TestFlight"
          : `Google Play · ${submissionDraft.track} · ${submissionDraft.rollout}%`
      }`}
    </text>
  ) : null
  const view = page
    ? pageView(page, deck, width, height, decisions, !showKeys)
    : viewFor(
        section,
        deck,
        sel,
        lower,
        width,
        envProfile,
        pending,
        region === "content" && !showKeys ? reveal : undefined,
        envFooter,
      )

  useKeyboard((key) => {
    if (editing.current) return
    keyCount.current += 1
    setFlash(undefined)
    const name = keyName(key)
    const enter = key.name === "return" || key.name === "enter"
    if (linePrompt) {
      if (name === "escape" || (key.ctrl && name === "c")) {
        key.preventDefault()
        return setLinePrompt(undefined)
      }
      if (enter && !key.repeated) {
        key.preventDefault()
        return linePrompt.confirm(linePrompt.value.trim())
      }
      return
    }
    if (submissionDraft && submitCandidate && onSubmitBuild) {
      if (name === "escape" || (key.ctrl && name === "c")) return setSubmissionDraft(undefined)
      if (name === "up" || name === "down") {
        const selected =
          (submissionDraft.selected + (name === "up" ? -1 : 1) + submissionDraft.builds.length) %
          submissionDraft.builds.length
        return setSubmissionDraft({ ...submissionDraft, selected })
      }
      if (submitCandidate.os === "android" && name === "t") {
        return setSubmissionDraft({
          ...submissionDraft,
          track: nextChoice(PLAY_TRACKS, submissionDraft.track) ?? "internal",
        })
      }
      if (submitCandidate.os === "android" && name === "%") {
        return setSubmissionDraft({ ...submissionDraft, rollout: rolloutAfter(submissionDraft.rollout) })
      }
      if (enter && !key.repeated) {
        setSubmissionDraft(undefined)
        return runProjectAction(async () => {
          setSubmitting(true)
          try {
            const target = submissionTarget(submitCandidate)
            const result = await onSubmitBuild(
              submitCandidate,
              target,
              target === "play" ? submissionDraft.track : "testflight",
              target === "play" && submissionDraft.rollout < 100 ? submissionDraft.rollout : undefined,
              { kind: "human", name: "you" },
            )
            if (!onReload) changeDeck({ submissions: [result, ...deck.submissions] })
            return { tone: "ok", text: `Submitted build #${submitCandidate.id}` }
          } finally {
            setSubmitting(false)
            await refreshProject()
          }
        })
      }
      return
    }
    if (envDraft) {
      const { profile, field, name, value, secret } = envDraft
      if (key.name === "escape" || (key.ctrl && key.name === "c")) {
        key.preventDefault()
        return setEnvDraft(undefined)
      }
      if (enter) {
        key.preventDefault()
        if (field === "name") {
          if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) return report("warn", "Use uppercase letters, digits, and underscores")
          return setEnvDraft({ ...envDraft, field: "value" })
        }
        if (!onSetEnv) return
        setEnvDraft(undefined)
        return runProjectAction(async () => {
          try {
            await onSetEnv(profile, name, value, secret)
          } catch {
            return { tone: "err", text: `Could not save ${name}` }
          }
          await refreshProject()
          return { tone: "ok", text: `Saved ${name} for ${profile}` }
        })
      }
      if (key.name === "tab") {
        key.preventDefault()
        if (field !== "value") return
        if (name.startsWith("EXPO_PUBLIC_")) return report("warn", "EXPO_PUBLIC_* variables cannot be secret")
        return setEnvDraft({ ...envDraft, secret: !secret, value: secret ? "" : value })
      }
      if (field === "value" && secret) {
        key.preventDefault()
        if (key.name === "backspace") setEnvDraft({ ...envDraft, value: [...value].slice(0, -1).join("") })
        else if (!key.ctrl && !key.meta && !key.option && key.sequence && [...key.sequence].every(printable))
          setEnvDraft({ ...envDraft, value: value + key.sequence })
      }
      return
    }
    if (key.name === "q" || (key.ctrl && key.name === "c")) {
      if (changingProject.current) return report("info", "Wait for the current project action to finish")
      renderer.destroy()
      return
    }
    if (inSetup) {
      if (setupBusy) return
      if (key.name === "up" || key.name === "down") {
        const step = key.name === "up" ? -1 : 1
        setSetupSelected((index) => Math.min(setupChoices.length - 1, Math.max(0, index + step)))
      }
      const choice = setupChoices[setupSelected]?.id
      if (enter && choice) {
        if (choice === "skip" || !onFirstRunContinue) {
          setSetupDone(true)
          return report("info", "Skipped project setup")
        }
        if (choice === "other") return setSetupError(frameworkOverrideHint)
        setSetupBusy(true)
        setSetupError(undefined)
        void onFirstRunContinue(choice).then(
          (nextDeck) => {
            setConfiguredDeck(nextDeck)
            setEnvProfile(nextDeck.profiles.includes("production") ? "production" : (nextDeck.profiles[0] ?? null))
            setSetupDone(true)
            report("ok", "Created shipdeck.json")
          },
          () => {
            setSetupError("Could not write shipdeck.json. Choose Start fresh or Skip to continue.")
            setSetupBusy(false)
            report("err", "Could not write shipdeck.json")
          },
        )
      }
      return
    }
    const question = name === "?"
    if (showKeys) {
      if (question || key.name === "escape") setShowKeys(false)
      return
    }
    if (question) {
      setReveal(undefined)
      return setShowKeys(true)
    }
    if (section === "agents" && (!page || page.kind === "agentSession") && (name === "y" || name === "n")) {
      const approval = page ? sessionApproval : pending.find((entry) => entry.agentId === agentId)
      if (deck.demo && approval) {
        const decision = key.name === "y" ? "approved" : "denied"
        setDecisions((previous) =>
          previous.has(approval.id) ? previous : new Map(previous).set(approval.id, decision),
        )
        return demoResult(decision === "approved" ? "Approved request" : "Denied request")
      }
      if (approval && onResolveApproval) {
        const decision = name === "y" ? "approved" : "denied"
        const recorded = onResolveApproval(approval.id, decision)
        reloadApprovals()
        if (!recorded) return report("warn", "That request expired or was already answered")
        return report(
          decision === "approved" ? "ok" : "info",
          decision === "approved" ? "Approved request" : "Denied request",
        )
      }
      if (approval) return planned(name === "y" ? "Approving agent requests" : "Denying agent requests")
      if (name === "n") return report("info", "No pending approval")
    }
    if (name === "y" && page?.kind === "build") {
      // The failed-build page offers "y Copy error" (Doop frame 12): the triage title and the log line.
      const failed = deck.builds.find((entry) => entry.id === page.id)
      const triage = failed?.state === "failed" ? failed.triage : undefined
      if (triage) {
        const line = (deck.logs[page.id] ?? []).find((entry) => entry.n === triage.logLine)
        const error = line ? `${triage.title}\n${line.text}` : triage.title
        return runAsyncAction(async () => {
          try {
            if (await copyToClipboard(renderer, error)) return { tone: "ok", text: `Copied: ${triage.title}` }
          } catch {
            // Some terminals reject OSC 52 even though the renderer is active.
          }
          return { tone: "err", text: "Could not copy to the clipboard" }
        })
      }
    }
    if (name === "y") {
      const build =
        section === "builds"
          ? page?.kind === "build"
            ? deck.builds.find((entry) => entry.id === page.id)
            : deck.builds[sel]
          : undefined
      const channel = section === "updates" && !page ? deck.channels[sel] : undefined
      const command =
        page?.kind === "newBuild"
          ? newBuildCommand(page.state)
          : build
            ? `shipdeck build -p ${build.os} --profile ${build.profile}`
            : channel
              ? `shipdeck update --channel ${channel.name}`
              : undefined
      if (!command) return report("info", "Nothing to copy here")
      return runAsyncAction(async () => {
        try {
          if (await copyToClipboard(renderer, command)) return { tone: "ok", text: `Copied: ${command}` }
        } catch {
          // Some terminals reject OSC 52 even though the renderer is active.
        }
        return { tone: "err", text: "Could not copy to the clipboard" }
      })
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
      if (name === "escape" || (left && page.kind !== "newBuild")) {
        if (page.kind === "build" && page.fullLog) return setPage({ ...page, fullLog: undefined, frozenLog: undefined })
        return setPage(null)
      }
      if (page.kind === "newBuild") {
        if (name === "e") return void editConfig()
        if (enter) {
          if (!deck.demo) return void startLocalBuild(page.state)
          if (!page.state.profile || !deck.runners.some((runner) => runner.id === page.state.runner && runner.online)) {
            return report("warn", "Choose a profile and an online runner")
          }
          const build = startBuild(page.state, deck)
          changeDeck({ builds: [build, ...deck.builds] })
          setPage(null)
          setCursors((all) => ({ ...all, builds: HOME }))
          goSection("builds")
          return demoResult(`Started #${build.id} (${build.os})`)
        }
      }
      if (page.kind === "releaseNotes") {
        const commits = deck.releaseNotes?.commits ?? []
        if (up || down) {
          const next = stepCursor([commits.length], { zone: 0, row: page.selected }, up ? -1 : 1)
          return setPage({ ...page, selected: next.row })
        }
        if (name === "space") {
          const commit = commits[page.selected]
          if (!commit) return report("info", "No commit selected")
          const picked = new Set(page.picked)
          const included = !picked.delete(commit.sha)
          if (included) picked.add(commit.sha)
          setPage({ ...page, picked, text: storeText(commits, picked) })
          return report("ok", `${included ? "Included" : "Excluded"} commit ${commit.sha}`)
        }
        if (name === "l") {
          const language = nextChoice(LANGUAGES, page.language) ?? LANGUAGES[0] ?? "en-US"
          setPage({ ...page, language })
          return report("info", `Language: ${language}`)
        }
        if (name === "e") return planned("Editing release notes")
        if (enter) return planned("Submitting")
      }
      if (page.kind === "publishBlocked") {
        if (name === "n") {
          newBuild()
          return report("info", "Opened New build")
        }
        if (name === "d") return planned("Viewing the full fingerprint diff")
        if (name === "s") return planned("Publishing to staging")
        if (name === "!") return report("warn", "This update needs a new native build")
      }
      if (page.kind === "agentSession") {
        if (name === "p") return pauseAgent(currentAgent)
        if (name === "t") return planned("Viewing full agent transcripts")
      }
      if (page.kind === "build") {
        const build = deck.builds.find((entry) => entry.id === page.id)
        if (!build) return report("info", "No build selected")
        if (build.state === "failed" && !page.fullLog) {
          if (name === "l") {
            setPage({ ...page, fullLog: openLog(build) })
            return report("info", "Opened full log")
          }
          if (name === "n" || name === "N") {
            const log = page.errorLog ?? openLog(build)
            const errors = log.flatMap((line, index) => (line.stream === "err" ? [index] : []))
            if (!errors.length) return report("info", "No error lines in this log")
            const from =
              page.highlighted ?? log.findIndex((line) => line.n !== undefined && line.n === build.triage?.logLine)
            const previous = key.shift || name === "N"
            const highlighted = previous
              ? (errors.findLast((index) => index < from) ?? errors.at(-1))
              : (errors.find((index) => index > from) ?? errors[0])
            setPage({ ...page, errorLog: log, highlighted })
            return report("info", `${previous ? "Previous" : "Next"} error`)
          }
          if (name === "f") {
            const command = build.triage?.autoFix?.command
            return report("info", command ? `Fix: ${command}` : "No suggested fix for this build")
          }
          if (name === "d") return planned("Comparing builds")
          if (name === "r") {
            if (!deck.demo && onStartBuild) return void retryLocalBuild(build)
            const result = sectionAction("builds", "r", deck, deck.builds.indexOf(build), -1)
            if (result?.deck) {
              changeDeck(result.deck)
              setPage(null)
              setCursors((all) => ({ ...all, builds: HOME }))
            }
            if (result) setFlash(result.flash)
            return
          }
        } else {
          if (name === "f") {
            const following = page.frozenLog !== undefined
            setPage({ ...page, frozenLog: following ? undefined : [...(page.fullLog ?? deck.logs[build.id] ?? [])] })
            return report("info", following ? "Following the log" : "Stopped following")
          }
          if (name === "c") {
            if (build.state !== "running") return report("info", "This build is no longer running")
            if (!deck.demo) {
              if (!onCancelBuild?.(build.id)) return planned("Canceling builds")
              return report("ok", `Canceled build #${build.id}`)
            }
            changeDeck({
              builds: deck.builds.map((entry) =>
                entry.id === build.id
                  ? {
                      ...entry,
                      state: "canceled",
                      finishedAt: deck.now,
                      steps: entry.steps.map((step) =>
                        step.state === "running" ? { ...step, state: "canceled" } : step,
                      ),
                    }
                  : entry,
              ),
            })
            return demoResult(`Canceled build #${build.id}`)
          }
          if (name === "o") return planned("Opening build artifacts")
          if (name === "/") return planned("Searching logs")
        }
      }
      if (name === "/") return planned("Filtering")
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
      if (key.name === "escape") {
        setReveal(undefined)
        return setRegion("sidebar")
      }
      // tab: next pane (Doop frame 10): the lists top to bottom, then back to the sidebar.
      if (key.name === "tab") {
        const next = key.shift ? -1 : view.zones.findIndex((rows, zone) => zone > cursor.zone && rows > 0)
        if (next > 0) return setCursor({ top: cursor.top, zone: next, lower: 0 })
        if (cursor.zone > 0) setCursor({ ...cursor, zone: 0 })
        setReveal(undefined)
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
      if (left) {
        setReveal(undefined)
        return setRegion("sidebar")
      }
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
    if (name === "/") return planned("Filtering")
    if (section === "agents") {
      if (name === "p") return pauseAgent(currentAgent)
      if (name === "x") {
        if (!currentAgent) return report("info", "No agent selected")
        if (flash?.revokeAgentId !== currentAgent.id || key.repeated) {
          return setFlash({
            tone: "warn",
            text: `Press x again to revoke ${currentAgent.name}'s token`,
            revokeAgentId: currentAgent.id,
          })
        }
        if (!deck.demo) return planned("Revoking agent tokens")
        const agents = deck.agents.filter((agent) => agent.id !== currentAgent.id)
        changeDeck({
          agents,
          approvals: deck.approvals.filter((approval) => approval.agentId !== currentAgent.id),
        })
        setCursor({ top: Math.max(0, Math.min(sel, agents.length - 1)), zone: 0, lower: 0 })
        return demoResult(`Revoked ${currentAgent.name}'s token`)
      }
      if (name === "e" || (enter && lower >= 0)) {
        if (!currentAgent) return report("info", "No agent selected")
        const action = permissionOrder[lower]
        if (!action) {
          setCursor({ top: sel, zone: 1, lower: 0 })
          return report("info", "Press e or enter to cycle the selected permission")
        }
        if (action === "credentials") return report("warn", "Agents cannot read or export credentials")
        if (!deck.demo) return planned("Editing agent permissions")
        const permission = permissionAfter(currentAgent, action)
        changeDeck({
          agents: deck.agents.map((agent) =>
            agent.id === currentAgent.id
              ? { ...agent, permissions: { ...agent.permissions, [action]: permission } }
              : agent,
          ),
        })
        return demoResult(`${permissionLabel(action)}: ${permission}`)
      }
      if (enter) {
        if (!currentAgent) return report("info", "No agent selected")
        const approval = pending.find((entry) => entry.agentId === currentAgent.id)
        const session =
          deck.sessions.find((entry) => entry.agentId === currentAgent.id && entry.id === approval?.sessionId) ??
          selectedSession(deck, currentAgent.id)
        return setPage({ kind: "agentSession", agentId: currentAgent.id, sessionId: session?.id })
      }
    }
    if (!deck.demo && region === "content" && !changingProject.current) {
      if (onSubmitBuild && section === "submit" && name === "n") return beginSubmission()
      if (onSubmitBuild && section === "builds" && name === "s") {
        const build = deck.builds[sel]
        if (!build) return report("info", "No build selected")
        return beginSubmission(build)
      }
      if (onAddDevice && section === "devices" && name === "a") {
        return setLinePrompt({
          label: "Name | UDID",
          value: "",
          confirm(value) {
            const [deviceName, udid, extra] = value.split("|").map((field) => field.trim())
            if (!deviceName || !udid || extra !== undefined)
              return report("warn", "Enter a name and UDID separated by |")
            setLinePrompt(undefined)
            return runProjectAction(async () => {
              setLiveDevices(await onAddDevice(deviceName, udid))
              return { tone: "ok", text: `Registered ${deviceName}` }
            })
          },
        })
      }
      if (section === "credentials") {
        const row = deck.credentials[sel]
        if (onIosSigning && (name === "g" || name === "r")) {
          const bundle =
            row?.os === "ios" && row.detail
              ? row.detail
              : (deck.project.iosBundleId ?? (deck.project.androidPackage ? "" : deck.project.bundleId))
          if (!bundle) return report("warn", "Set expo.ios.bundleIdentifier first")
          const action = name === "r" ? "renew" : "generate"
          return setLinePrompt({
            label: `${action === "renew" ? "Renew" : "Generate"} ${bundle} · store or internal`,
            value: row?.id.includes(":IOS_APP_ADHOC:") ? "internal" : "store",
            confirm(value) {
              if (value !== "store" && value !== "internal") return report("warn", "Enter store or internal")
              setLinePrompt(undefined)
              return runProjectAction(async () => {
                await onIosSigning(action, bundle, value === "internal")
                await refreshProject()
                return { tone: "ok", text: `${action === "renew" ? "Renewed" : "Generated"} iOS signing` }
              })
            },
          })
        }
        if (onImportKeystore && name === "u") {
          return setLinePrompt({
            label: "Keystore path | alias",
            value: "",
            confirm(value) {
              const [path, alias, extra] = value.split("|").map((field) => field.trim())
              if (!path || !alias || extra !== undefined) return report("warn", "Enter a path and alias separated by |")
              setLinePrompt(undefined)
              return runProjectAction(async () => {
                editing.current = true
                try {
                  await renderer.suspend()
                  await onImportKeystore(path, alias)
                } finally {
                  try {
                    await renderer.resume()
                  } finally {
                    editing.current = false
                  }
                }
                await refreshProject()
                return { tone: "ok", text: "Imported Android keystore" }
              })
            },
          })
        }
        if (onExportCredential && name === "x") {
          if (!row || row.state === "missing") return report("info", "Select an installed credential")
          return setLinePrompt({
            label: "New export directory",
            value: "",
            confirm(directory) {
              if (!directory) return report("warn", "Enter a directory")
              setLinePrompt(undefined)
              return runProjectAction(async () => {
                await onExportCredential(row, directory)
                return { tone: "ok", text: `Exported signing credentials to ${directory}` }
              })
            },
          })
        }
      }
    }
    if (section === "submit" && name === "w") {
      const notes = deck.releaseNotes
      return setPage({
        kind: "releaseNotes",
        selected: 0,
        picked: new Set(notes?.commits.filter(pickedByDefault).map((commit) => commit.sha)),
        text: notes?.text ?? "",
        language: notes?.language ?? "en-US",
      })
    }
    if (section === "updates" && !frameworkSupportsUpdates(deck.project.framework)) {
      if (name === "o") return report("info", "Upload a file with shipdeck submit --ipa <file> or --aab <file>")
      if (name === "p" || name === "%" || name === "b") return report("info", "Updates are Expo only")
    }
    if (section === "updates" && name === "p" && deck.demo && deck.pendingPublish) {
      return setPage({ kind: "publishBlocked", publish: deck.pendingPublish })
    }
    if (section === "updates" && !deck.demo) {
      const channel = deck.channels[sel]
      if (name === "p" && onPublishUpdate) {
        if (!channel) return report("info", "Publish the first update for a channel with shipdeck update")
        return runProjectAction(async () => {
          const at = keyCount.current
          const result = await onPublishUpdate(channel.name)
          if ("blocked" in result) {
            if (at === keyCount.current) setPage({ kind: "publishBlocked", publish: result.blocked })
            return { tone: "warn", text: `Publish blocked for ${channel.name}` }
          }
          await refreshProject()
          return { tone: "ok", text: `Published to ${channel.name}` }
        })
      }
      if (name === "%" && onUpdateRollout) {
        if (!channel) return report("info", "No channel selected")
        const percent = rolloutAfter(channel.rolloutPercent)
        return runProjectAction(async () => {
          await onUpdateRollout(channel.name, percent)
          await refreshProject()
          return { tone: "ok", text: `Set ${channel.name} rollout to ${percent}%` }
        })
      }
      if (name === "b" && onRollbackUpdate) {
        if (!channel) return report("info", "No channel selected")
        return runProjectAction(async () => {
          const update = await onRollbackUpdate(channel.name)
          await refreshProject()
          return { tone: "ok", text: `Rolled back ${channel.name} (${update.id})` }
        })
      }
    }
    if (section === "builds") {
      if (name === "n") return newBuild()
      // Doop frame 28: the missing-CLI notice on an empty Builds pane.
      const cli = deck.project.framework === "exact" || deck.project.framework === "flutter"
      if (cli && deck.builds.length === 0 && name === "c")
        return runProjectAction(async () => {
          await refreshProject()
          return { tone: "info", text: "Checked the toolchain again" }
        })
      if (cli && deck.builds.length === 0 && name === "u") return newBuild()
      const build = deck.builds[sel]
      if (enter && build) {
        const log = readBuildLog?.(build.id, false)
        if (log) changeDeck({ logs: { ...deck.logs, [build.id]: log } })
        return setPage({ kind: "build", id: build.id })
      }
      if (!deck.demo && onStartBuild && name === "r" && (build?.state === "failed" || build?.state === "canceled")) {
        return void retryLocalBuild(build)
      }
    }
    if (section === "config") {
      if (name === "e") return void editConfig()
      if (name === "v") {
        return runAsyncAction(async () => {
          try {
            await readConfig(deck.project.root)
            return { tone: "ok", text: "shipdeck.json is valid" }
          } catch (error) {
            const issue = error instanceof ZodError ? error.issues[0]?.message : undefined
            const text =
              issue ?? (error instanceof SyntaxError ? "Invalid JSON in shipdeck.json" : "Could not read shipdeck.json")
            return { tone: "err", text }
          }
        })
      }
    }
    if (section === "env") {
      const entry = envRows(deck.env, envProfile)[sel]
      if (name === "v") {
        if (!entry) return report("info", "No environment variable selected")
        if (region !== "content") return report("info", "Focus the Env list to reveal a value")
        if (deck.demo) {
          setReveal({ name: entry.name })
          return report("info", "Value revealed for 10 seconds")
        }
        if (!envProfile) return report("info", "Select a profile to reveal a value")
        if (!onRevealEnv || !isSecretInProfile(entry, envProfile)) return report("info", "No secret selected")
        setReveal(undefined)
        return runAsyncAction(async () => {
          const at = keyCount.current
          try {
            const value = await onRevealEnv(envProfile, entry.name)
            if (value === undefined) return { tone: "info", text: "No secret selected" }
            if (at === keyCount.current) setReveal({ name: entry.name, value })
            return { tone: "info", text: "Value revealed for 10 seconds" }
          } catch {
            return { tone: "err", text: "Could not reveal the secret" }
          }
        })
      }
      if (name === "x" && deck.demo) {
        if (!entry) return report("info", "No environment variable selected")
        const env = deck.env.filter((variable) => variable !== entry)
        changeDeck({ env })
        setCursor({ ...HOME, top: Math.max(0, Math.min(sel, envRows(env, envProfile).length - 1)) })
        return demoResult(`Deleted ${entry.name}`)
      }
      if (
        !deck.demo &&
        ((onSetEnv && (name === "a" || enter)) || (onDeleteEnv && name === "x") || (onPullEnv && name === "p"))
      ) {
        if (region !== "content") return report("info", "Focus the Env list first")
        if (!envProfile) return report("info", "Select an Env profile first")
        setReveal(undefined)
        if (name === "p" && onPullEnv)
          return runProjectAction(async () => {
            await onPullEnv(envProfile)
            return { tone: "ok", text: `Wrote .env.${envProfile}` }
          })
        if (name === "a") return setEnvDraft({ profile: envProfile, name: "", value: "", secret: false, field: "name" })
        if (!entry) return report("info", "No environment variable selected")
        if (enter) {
          const secret = isSecretInProfile(entry, envProfile)
          return setEnvDraft({
            profile: envProfile,
            name: entry.name,
            value: secret ? "" : (entry.values[envProfile] ?? ""),
            secret,
            field: "value",
          })
        }
        if (onDeleteEnv)
          return runProjectAction(async () => {
            await onDeleteEnv(envProfile, entry.name)
            await refreshProject()
            setCursor(HOME)
            return { tone: "ok", text: `Deleted ${entry.name} from ${envProfile}` }
          })
      }
    }
    if (section === "runners" && name === "c" && !deck.demo) {
      const local = probeLocalRunner()
      const previous = deck.runners.find((runner) => runner.kind === "local")
      const runners = previous
        ? deck.runners.map((runner) =>
            runner === previous ? { ...local, busy: runner.busy, lastBuildAt: runner.lastBuildAt } : runner,
          )
        : [local, ...deck.runners]
      changeDeck({ runners })
      return report("ok", `Checked local: Xcode ${local.xcode ?? "unavailable"}, JDK ${local.jdk ?? "unavailable"}`)
    }
    const result = sectionAction(section, enter ? "enter" : name, deck, sel, lower)
    if (result) {
      if (result.deck) changeDeck(result.deck)
      if (result.selected !== undefined) setCursor({ ...HOME, top: result.selected })
      if (result.go) goSection(result.go)
      setFlash(result.flash)
    }
  })

  if (inSetup) {
    return (
      <Shell mode="setup" section={section} counts={{}} hints={firstRunHints} flash={flash}>
        <FirstRunScreen deck={deck} selected={setupSelected} width={Math.max(0, width - 8)} error={setupError} />
      </Shell>
    )
  }
  const counts = sidebarCounts(deck)
  if (deck.demo && section === "agents") {
    delete counts.credentials
    delete counts.env
  }
  const hintBar: readonly Hint[] = showKeys
    ? keysOverlayHints
    : submissionDraft
      ? [
          ["↑↓", "Build"],
          ...(submitCandidate?.os === "android"
            ? ([
                ["t", "Track"],
                ["%", "Rollout"],
              ] as const)
            : []),
          ["enter", "Submit"],
          ["esc", "Cancel"],
        ]
      : view.hints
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
            showKeys || page || section !== "builds"
              ? hintBar
              : [
                  ["1-9", "Section"],
                  ["n", "New"],
                  ["enter", "Logs"],
                  ["r", "Retry"],
                  ["shift+/", "More"],
                ]
          }
          flash={flash}
          overlay={overlay}
        >
          {actionFooter}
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
        flash={flash}
        overlay={overlay}
        sidebarFocused={region === "sidebar" && !page}
      >
        {actionFooter}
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
    (sum, entry) =>
      sum + Object.values(entry.values).filter((value) => value !== null).length + (entry.secretProfiles?.length ?? 0),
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
  revealed?: EnvReveal,
  envFooter?: ReactNode,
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
            expoOnly={!frameworkSupportsUpdates(deck.project.framework)}
            channels={deck.channels}
            updates={deck.updates}
            selected={sel}
            lowerSelected={lower}
            width={inner}
            now={deck.now}
          />
        ),
        hints: frameworkSupportsUpdates(deck.project.framework) ? updatesHints : updatesExpoOnlyHints,
        zones: frameworkSupportsUpdates(deck.project.framework)
          ? [deck.channels.length, channelHistory(deck.channels[sel], deck.updates).length]
          : [0, 0],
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
        node: (
          <EnvScreen
            env={deck.env}
            profiles={deck.profiles}
            profile={envProfile}
            selected={sel}
            width={inner}
            revealed={revealed}
            footer={envFooter}
          />
        ),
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
  return runner?.online ? toolchainOrder.length : 0
}

function selectedSession(deck: Deck, agentId: string) {
  const sessions = deck.sessions.filter((session) => session.agentId === agentId)
  return sessions.reduce<(typeof sessions)[number] | undefined>(
    (latest, session) => (!latest || session.startedAt > latest.startedAt ? session : latest),
    undefined,
  )
}

function pageView(
  page: Page,
  deck: Deck,
  width: number,
  height: number,
  decisions: ReadonlyMap<string, ApprovalDecision>,
  interactive: boolean,
): View {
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
          picked={page.picked}
          selected={page.selected}
          text={page.text}
          language={page.language}
          width={inner}
          rowBudget={Math.max(2, height - (width < layout.compactBelow ? 19 : 21))}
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
  const log = page.frozenLog ?? page.fullLog ?? deck.logs[build.id] ?? []
  if (build.state === "failed" && !page.fullLog) {
    return {
      node: <BuildFailedScreen build={build} log={page.errorLog ?? log} width={inner} highlighted={page.highlighted} />,
      hints: buildFailedHints(lastGoodBuild(build, deck.builds)),
      zones: [],
    }
  }
  return {
    node: (
      <BuildLogScreen
        build={build}
        log={log}
        now={deck.now}
        width={inner}
        full={page.fullLog !== undefined}
        following={page.frozenLog === undefined}
        interactive={interactive}
      />
    ),
    hints: buildLogHints,
    zones: [],
  }
}

// Re-exported for the headless list command so both views agree on wording.
export { buildStatusLabel, versionLabel }
