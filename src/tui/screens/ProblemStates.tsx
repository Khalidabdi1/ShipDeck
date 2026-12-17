import type { Runner } from "../../core/model"
import { Notice, Pane } from "../components"
import { color } from "../theme"

/** The design's line for this Mac; the Builds screen words it from the runners it really has. */
const NO_BUILDS_BODY = "This Mac can build iOS. Android needs a runner or the SDK."

export function noBuildsBody(runners: Runner[]): string {
  const online = runners.filter((r) => r.online)
  const ios = online.some((r) => r.os === "macos" && r.xcode)
  const android = online.some((r) => r.androidSdk)
  const local = runners.find((r) => r.kind === "local")
  const here = local?.os === "macos" ? "This Mac" : "This machine"
  if (ios && android) return "Your runners can build iOS and Android."
  if (ios) return `${local?.xcode ? here : "A runner"} can build iOS. Android needs a runner or the SDK.`
  if (android) return `${local?.androidSdk ? here : "A runner"} can build Android. iOS needs a Mac runner with Xcode.`
  return "No runner can build yet. Add one, or install Xcode or the Android SDK."
}

export function NoBuildsNotice({ body = NO_BUILDS_BODY }: { body?: string }) {
  return (
    <Notice
      tone="info"
      title="No builds yet"
      body={body}
      actionGap={1}
      actions={[
        ["n", "First build"],
        ["a", "Add runner"],
      ]}
    />
  )
}

export function RunnerOfflineNotice({
  runner,
  elapsed,
  buildId,
}: {
  runner: string
  elapsed: string
  buildId: number
}) {
  return (
    <Notice
      tone="warn"
      title="No runner online for Android"
      body={`${runner} hasn't answered ssh for ${elapsed}. Build #${buildId} is queued.`}
      actionGap={1}
      actions={[
        ["r", "Retry ssh"],
        ["l", "Run locally"],
      ]}
    />
  )
}

export function StoreKeyExpiredNotice({ keyLabel }: { keyLabel: string }) {
  return (
    <Notice
      tone="error"
      title="App Store key expired"
      body={`App Store Connect rejected API key ${keyLabel}\n(401). Uploads are paused.`}
      actionGap={1}
      actions={[
        ["u", "Upload new key"],
        ["o", "Open ASC"],
      ]}
    />
  )
}

export function AndroidSdkMissingNotice() {
  return (
    <Notice
      tone="warn"
      title="Android SDK not found"
      body="No ANDROID_HOME and no sdkmanager on this Mac."
      actionGap={1}
      actions={[
        ["i", "Install (2.1 GB)"],
        ["a", "Use remote"],
      ]}
    />
  )
}

export function NoChannelsNotice() {
  return (
    <Notice
      tone="info"
      title="No channels yet"
      body="Builds must include expo-updates. ShipDeck can add it and point it at your update URL."
      actionGap={1}
      actions={[["s", "Set up updates"]]}
    />
  )
}

export function OfflineNotice() {
  return (
    <Notice
      tone="warn"
      title="You're offline"
      body="Builds on this machine keep going. Uploads and submits wait and retry on their own."
      actionGap={1}
      actions={[["q", "Show queue"]]}
    />
  )
}

/** Doop frame 28: a build tool ShipDeck needs isn't on this runner. ShipDeck never installs it. */
export function ToolchainMissingNotice({
  tool,
  name,
  url,
  runner,
  other,
}: {
  tool: string
  name: string
  url: string
  runner: string
  /** Another runner that has the tool */
  other?: string
}) {
  return (
    <Notice
      tone="error"
      title={`${tool} isn't installed on ${runner}`}
      body={`ShipDeck doesn't install toolchains. Get ${name} from ${url}${other ? `, or build on ${other}` : ""}.`}
      actionGap={0}
      actions={[["c", "Check again"], ...(other ? ([["u", `Use ${other}`]] as const) : [])]}
    />
  )
}

/** Doop frame 28: the Updates section for a project that isn't Expo. */
export function UpdatesExpoOnlyNotice() {
  return (
    <Notice
      tone="info"
      title="Updates are Expo only"
      body="Exact, Flutter, Swift and Kotlin apps ship through the stores. Submit a build, or upload your own .ipa / .aab."
      actionGap={0}
      actions={[
        ["2", "Submit"],
        ["o", "Upload a file"],
      ]}
    />
  )
}

/** Doop frame 28: Apple rejects uploads built with an older SDK (ITMS-90725). */
export function XcodeTooOldNotice({
  xcode,
  required,
  from,
  runner,
}: {
  xcode: string
  required: number
  from: string
  runner: string
}) {
  return (
    <Notice
      tone="warn"
      title={`Xcode ${xcode} is too old from ${from}`}
      body={`Apple will reject uploads not built with the iOS ${required} SDK (ITMS-90725). Update Xcode on ${runner}.`}
      actionGap={0}
      actions={[
        ["enter", "Upload anyway"],
        ["esc", "Cancel"],
      ]}
    />
  )
}

/** Doop frame 18 · States reference. Individual notices also fit inside the pane that owns them. */
export function ProblemStatesScreen({
  width,
  runner,
  elapsed,
  buildId,
  keyLabel,
}: {
  width: number
  runner: string
  elapsed: string
  buildId: number
  keyLabel: string
}) {
  const sideBySide = width >= 88
  const columns = [
    [
      ["Builds", <NoBuildsNotice key="builds" />],
      ["Submit", <StoreKeyExpiredNotice key="submit" keyLabel={keyLabel} />],
      ["Updates", <NoChannelsNotice key="updates" />],
    ],
    [
      ["Runners", <RunnerOfflineNotice key="runner" runner={runner} elapsed={elapsed} buildId={buildId} />],
      ["Runners · local", <AndroidSdkMissingNotice key="sdk" />],
      ["Anywhere", <OfflineNotice key="offline" />],
    ],
  ] as const
  return (
    <box flexDirection="column" gap={1}>
      <text fg={color.faint} flexShrink={0}>
        EVERY PROBLEM NAMES WHAT HAPPENED AND GIVES A KEY TO FIX IT
      </text>
      {columns[0].map((left, row) => (
        <box key={left[0]} flexDirection={sideBySide ? "row" : "column"} gap={sideBySide ? 2 : 1} flexShrink={0}>
          {[left, columns[1][row]].map(
            (item) =>
              item && (
                <box key={item[0]} flexDirection="column" width={sideBySide ? Math.floor((width - 2) / 2) : width}>
                  <Pane title={item[0]} grow>
                    {item[1]}
                  </Pane>
                </box>
              ),
          )}
        </box>
      ))}
    </box>
  )
}

export const problemStatesHints = [] as const
