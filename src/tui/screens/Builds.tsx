import { TextAttributes } from "@opentui/core"
import { stringWidth } from "bun"
import {
  type Build,
  type Deck,
  type Framework as FrameworkId,
  frameworkLabels,
  frameworkSupportsUpdates,
} from "../../core/model"
import { Actor, type Column, Framework, Pane, Platform, Status, Table } from "../components"
import { age, buildStatusLabel, frameworkSdkLabel, paneInnerWidth, versionLabel } from "../format"
import { color, layout } from "../theme"
import { NoBuildsNotice, noBuildsBody, ToolchainMissingNotice } from "./ProblemStates"

const dot = <span fg={color.faint}>{" · "}</span>

const cliTools = {
  exact: { tool: "exact", name: "Expo Exact", url: "github.com/expo/exact" },
  flutter: { tool: "flutter", name: "Flutter", url: "docs.flutter.dev/install" },
} as const

/** Doop frame 28: the framework's CLI isn't on this machine; name a runner that has it. */
function cliMissing(deck: Deck, framework: FrameworkId) {
  if (framework !== "exact" && framework !== "flutter") return undefined
  const has = (r: Deck["runners"][number]) => (framework === "exact" ? r.exact : r.flutter)
  const local = deck.runners.find((r) => r.kind === "local")
  if (!local || has(local)) return undefined
  const other = deck.runners.find((r) => r.kind !== "local" && r.online && has(r))?.id
  return { ...cliTools[framework], runner: local.id, ...(other && { other }) }
}

/** Doop frame 01 · Builds (home). */
export function BuildsScreen({ deck, selected, cols }: { deck: Deck; selected: number; cols: number }) {
  const compact = cols < layout.compactBelow
  const { project } = deck
  const framework = project.framework ?? "expo"
  const missingTool = cliMissing(deck, framework)
  // Badge + " · name · id · sdk · " must fit one row; on a narrow pane "(build 12)" shortens to "(12)".
  const versionLong = `v${project.version} (build ${project.buildNumber})`
  const lineWidth = stringWidth(
    `▌${framework} · ${project.name} · ${project.bundleId} · ${frameworkSdkLabel(project)} · ${versionLong}`,
  )
  const projectVersion =
    lineWidth <= paneInnerWidth(cols) ? versionLong : `v${project.version} (${project.buildNumber})`
  const local = deck.runners.find((r) => r.kind === "local")
  const remote = deck.runners.find((r) => r.kind === "ssh")
  const columns: Column<Build>[] = [
    { header: "#", text: (b) => String(b.id) },
    { header: "OS", text: (b) => (b.os === "ios" ? "iOS" : "AND"), render: (b) => <Platform os={b.os} /> },
    { header: "Profile", text: (b) => b.profile },
    { header: "Version", text: versionLabel, optional: true },
    {
      header: "Status",
      text: (b) => `x ${buildStatusLabel(b, compact, framework)}`,
      render: (b) => <Status state={b.state} label={buildStatusLabel(b, compact, framework)} />,
    },
    { header: "Runner", text: (b) => b.runner, optional: true },
    {
      header: "By",
      optional: true,
      text: (b) => `x ${b.by.name}`,
      render: (b) => <Actor kind={b.by.kind} name={b.by.name} />,
    },
    { header: "Age", text: (b) => age(b.createdAt, deck.now), align: "right" },
  ]
  const table = (
    <Pane title={`Builds (${deck.builds.length})`} focused>
      {deck.builds.length === 0 ? (
        missingTool ? (
          <ToolchainMissingNotice {...missingTool} />
        ) : (
          <NoBuildsNotice body={noBuildsBody(deck.runners)} />
        )
      ) : (
        <Table
          columns={compact ? columns.filter((c) => !c.optional) : columns}
          rows={deck.builds}
          selected={selected}
          width={compact ? cols - 2 - 2 - 4 : paneInnerWidth(cols)}
          nameColumn={2}
        />
      )}
    </Pane>
  )
  if (compact) return table
  return (
    <>
      <Pane title="Project">
        <box flexDirection="row" flexShrink={0} height={1}>
          <Framework fw={framework} />
          <text fg={color.muted} flexGrow={1} wrapMode="none">
            {dot}
            <span fg={color.ink} attributes={TextAttributes.BOLD}>
              {project.name}
            </span>
            {dot}
            {project.bundleId}
            {dot}
            {frameworkSdkLabel(project)}
            {dot}
            {projectVersion}
          </text>
        </box>
        <text fg={color.muted}>
          {"runner "}
          <span fg={color.ink}>{local?.id ?? "none"}</span>
          {local
            ? ` ${local.os === "macos" ? "macOS" : "Linux"} ${local.osVersion}${local.xcode ? ` · Xcode ${local.xcode}` : ""}`
            : ""}
          {local && framework === "exact" && local.exact ? ` · exact ${local.exact}` : ""}
          {local && framework === "flutter" && local.flutter ? ` · Flutter ${local.flutter}` : ""}
          {remote ? (
            <>
              {dot}
              {"remote "}
              <span fg={color.ink}>{remote.id}</span>
              {` ${remote.cores} cores`}
            </>
          ) : null}
        </text>
        {frameworkSupportsUpdates(framework) ? null : (
          <text fg={color.faint}>
            {`OTA updates are Expo only · ${frameworkLabels[framework].replace(/^Expo /, "")} apps ship through the stores`}
          </text>
        )}
      </Pane>
      {table}
    </>
  )
}

export const buildsHints = [
  ["↑↓", "Move"],
  ["n", "New build"],
  ["enter", "Logs"],
  ["r", "Retry"],
  ["i", "Install"],
  ["s", "Submit"],
  ["tab", "Switch"],
  ["shift+/", "Keys"],
] as const
