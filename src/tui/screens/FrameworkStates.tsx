import { Framework, type FrameworkId, Pane } from "../components"
import { color } from "../theme"
import { ToolchainMissingNotice, UpdatesExpoOnlyNotice, XcodeTooOldNotice } from "./ProblemStates"

/** What each badge means: the files ShipDeck detects it from (Doop frame 28, left pane). */
const badges: { fw: FrameworkId; muted?: true; note: string }[] = [
  { fw: "expo", note: "app.json + expo package" },
  { fw: "exact", note: "app.json + app.contract" },
  { fw: "flutter", note: "pubspec.yaml" },
  { fw: "swift", note: ".xcodeproj / .xcworkspace" },
  { fw: "kotlin", note: "settings.gradle + app/" },
  { fw: "flutter", muted: true, note: "not buildable on this runner" },
]

/** Doop frame 28 · Framework badges and their problem states (a reference, like frame 18). */
export function FrameworkStatesScreen({ width }: { width: number }) {
  const half = Math.floor((width - 4) / 2)
  return (
    <box flexDirection="row" gap={4}>
      <box width={half} flexShrink={0}>
        <Pane title="Framework badge">
          {badges.map((b) => (
            <box key={`${b.fw}${b.muted ? "-muted" : ""}`} flexDirection="row" flexShrink={0}>
              <box width={13} flexShrink={0}>
                <Framework fw={b.fw} muted={b.muted} />
              </box>
              <text fg={color.muted}>{b.note}</text>
            </box>
          ))}
          <box height={1} flexShrink={0} />
          <text fg={color.faint} wrapMode="word">
            Identity colours only. States keep their own colours (✓ ok, × failed, ! warn); the name is always written
            out.
          </text>
        </Pane>
      </box>
      <box width={half} flexDirection="column" gap={1} flexShrink={0}>
        <ToolchainMissingNotice
          tool="flutter"
          name="Flutter"
          url="docs.flutter.dev/install"
          runner="local"
          other="linux-01"
        />
        <UpdatesExpoOnlyNotice />
        <XcodeTooOldNotice xcode="26.2" required={27} from="April 2027" runner="local" />
      </box>
    </box>
  )
}

export const frameworkStatesHints = [] as const
