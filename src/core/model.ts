/**
 * The data every screen renders. The TUI never reads files or calls APIs itself: the core layer
 * builds a `Deck` snapshot and the screens draw it.
 */

import type { Commit } from "./releasenotes"

export type Os = "ios" | "android"
export type Framework = "expo" | "exact" | "flutter" | "swift" | "kotlin"

export const frameworkLabels: Record<Framework, string> = {
  expo: "Expo",
  exact: "Expo Exact",
  flutter: "Flutter",
  swift: "Swift",
  kotlin: "Kotlin",
}
export const frameworkPlatforms: Record<Framework, Os[]> = {
  expo: ["ios", "android"],
  exact: ["ios", "android"],
  flutter: ["ios", "android"],
  swift: ["ios"],
  kotlin: ["android"],
}

/** Projects stored before framework detection are Expo projects. */
export function frameworkSupportsUpdates(framework: Framework = "expo"): boolean {
  return framework === "expo"
}

export type BuildState = "queued" | "running" | "ok" | "failed" | "canceled"
export type ActorKind = "human" | "agent" | "ci"

export interface Actor {
  kind: ActorKind
  name: string
}

export interface Project {
  framework?: Framework
  name: string
  /** Absolute path to the project root */
  root: string
  /** Display path, e.g. ~/code/harbor-app */
  displayPath: string
  bundleId: string
  iosBundleId?: string
  androidPackage?: string
  androidVersionCode?: number
  sdk: string
  version: string
  buildNumber: number
  /** Gradle wrapper version, when the android folder exists */
  gradle?: string
  /** Whether build numbers are bumped automatically */
  autoIncrement?: boolean
  /** Native projects: the Xcode workspace or project file name, e.g. Pocketlog.xcworkspace */
  xcodeContainer?: string
  /** Native projects: the Xcode scheme ShipDeck builds */
  scheme?: string
}

export interface Runner {
  id: string
  kind: "local" | "ssh"
  /** user@host for ssh runners */
  host?: string
  os: "macos" | "linux"
  osVersion: string
  cores: number
  xcode?: string
  jdk?: string
  androidSdk?: string
  node?: string
  online: boolean
  /** Builds currently running on it */
  busy: number
  /** Disk used by caches, in bytes */
  cacheBytes?: number
  /** CPU name, e.g. "M3 Pro" */
  chip?: string
  /** Package manager found, e.g. "pnpm 10" */
  packageManager?: string
  /** JDK vendor, e.g. "Temurin" */
  jdkVendor?: string
  ndk?: string
  cocoapods?: string
  /** Expo Exact CLI version, when `exact` is on PATH */
  exact?: string
  /** Flutter SDK version, when `flutter` is on PATH */
  flutter?: string
  disk?: { usedBytes: number; totalBytes: number }
  lastBuildAt?: number
  /** Connection settings used by the build executor for a configured SSH runner. */
  ssh?: { host: string; user?: string; port?: number; path?: string; workdir?: string }
}

export interface BuildStep {
  name: string
  state: BuildState
  /** Duration in ms once finished */
  durationMs?: number
  note?: string
}

export interface BuildTriage {
  /** Short status, e.g. "JDK 17 needed" */
  summary: string
  title: string
  cause: string
  fix: string
  /** 1-based number of the log line that matters */
  logLine?: number
  /** Total lines in the log, for "line 4,812 of 5,213" */
  logTotal?: number
  autoFix?: { label: string; command: string }
}

export interface Build {
  id: number
  os: Os
  profile: string
  version: string
  buildNumber: number
  projectRoot?: string
  state: BuildState
  /** 0–100 while running */
  progress?: number
  runner: string
  by: Actor
  /** Agent session that started it, if any */
  sessionId?: string
  commit: string
  branch: string
  createdAt: number
  finishedAt?: number
  steps: BuildStep[]
  artifact?: string
  /** Version reported by the Xcode toolchain that produced this build. */
  xcodeVersion?: string
  cache?: { hits: number; total: number; savedMs: number }
  triage?: BuildTriage
  /** Display-only provenance. The signing label contains no key material. */
  provenance?: { cleanTree?: boolean; signingLabel?: string; uploadedBy?: Actor }
}

export interface LogLine {
  /** 1-based line number in the full log */
  n?: number
  at: number
  stream: "out" | "err" | "step"
  text: string
}

export interface Submission {
  id: number
  buildId: number
  store: "app-store" | "play"
  track: string
  rolloutPercent?: number
  state: BuildState
  label: string
  createdAt: number
  by: Actor
  /** Artifact and store processing details shown below the submission. */
  detail?: string
  /** Build upload ID assigned by App Store Connect. */
  uploadId?: string
}

export interface Channel {
  name: string
  branch: string
  runtimeVersion: string
  rolloutPercent: number
  updateId?: string
}

export interface Update {
  id: string
  channel: string
  message: string
  runtimeVersion: string
  platforms: Os[]
  createdAt: number
  by: Actor
  /** Devices that have fetched it */
  devices: number
  rolloutPercent: number
  fingerprint: string
  /** After rollback, the device count is the number still on this update. */
  rolledBack?: boolean
}

/** A publish stopped by the native fingerprint check, before the update goes live. */
export interface BlockedPublish {
  channel: string
  runtimeVersion: string
  baselineBuildNumber: number
  baselineFingerprint: string
  currentFingerprint: string
  steps: BuildStep[]
  changes: { kind: "added" | "modified" | "removed"; label: string; detail: string }[]
  nextVersion: string
  alternate?: Pick<Channel, "name" | "runtimeVersion">
}

export interface Credential {
  id: string
  os: Os
  kind: "distribution-cert" | "development-cert" | "provisioning-profile" | "push-key" | "keystore" | "store-key"
  name: string
  detail: string
  expiresAt?: number
  state: "ok" | "expiring" | "expired" | "missing"
}

export interface EnvVar {
  /** Profiles whose effective value is stored in the vault. */
  secretProfiles?: string[]
  name: string
  /** Per profile: value, or null when unset in that profile */
  values: Record<string, string | null>
  secret: boolean
  used?: "build" | "build+ota"
}

export interface Device {
  id: string
  os: Os
  name: string
  model: string
  udid: string
  owner: string
  registered: boolean
  inProfile: boolean
  /** ASC registration alone does not identify the profiles containing a device. */
  inProfileKnown?: boolean
  connection?: "usb" | "adb wi-fi" | "booted"
  osVersion?: string
  installedBuild?: string
}

export type Permission = "always" | "ask" | "never"

export interface Agent {
  id: string
  kind: "agent" | "ci"
  name: string
  via: string
  lastAction: string
  lastActionAt: number
  working: boolean
  paused: boolean
  permissions: Record<AgentAction, Permission>
}

export type AgentAction = "read" | "build" | "publishPreview" | "submit" | "publishProduction" | "credentials"

export interface Approval {
  id: string
  agentId: string
  action: AgentAction
  summary: string
  reason: string
  createdAt: number
  sessionId?: string
  expiresAt?: number
  status?: "approved" | "denied" | "expired"
  approvedBy?: string
}

export interface SessionEvent {
  at: number
  state: BuildState | "waiting"
  tool: string
  text: string
  note?: string
}

export interface AgentSession {
  id: string
  agentId: string
  startedBy: Actor
  task: string
  startedAt: number
  events: SessionEvent[]
}

export interface Deck {
  project: Project
  /** Demo approvals only affect the current UI session. */
  demo?: boolean
  setup?: { appConfigFile?: string; easProfileCount?: number; androidSdk?: string }
  runners: Runner[]
  builds: Build[]
  submissions: Submission[]
  /** Display metadata for store accounts. Private key material stays in the vault. */
  storeAccounts?: Credential[]
  releaseNotes?: { since?: string; commits: Commit[]; text: string; language: string }
  channels: Channel[]
  updates: Update[]
  pendingPublish?: BlockedPublish
  credentials: Credential[]
  env: EnvVar[]
  profiles: string[]
  /** What each profile builds, for picker hints */
  profileInfo?: Record<string, { distribution: "store" | "internal" | "simulator"; devClient?: boolean }>
  devices: Device[]
  /** Inventory totals when the device list is a partial snapshot. */
  deviceInventory?: { total: number; registered: number; limit: number }
  agents: Agent[]
  approvals: Approval[]
  sessions: AgentSession[]
  config: ConfigEntry[]
  /** Recent log lines per build id (the TUI tails these; the full log stays in the store) */
  logs: Record<number, LogLine[]>
  /** "now" for relative ages; injectable for deterministic tests */
  now: number
}

export interface ConfigEntry {
  key: string
  value: string
  source: "shipdeck.json" | "eas.json" | "app.json" | "default" | "env"
  note?: string
  scope?: "machine"
}
