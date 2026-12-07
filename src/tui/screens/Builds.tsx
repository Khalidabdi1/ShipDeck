import { TextAttributes } from "@opentui/core"
import type { Build, Deck } from "../../core/model"
import { Actor, type Column, Pane, Platform, Status, Table } from "../components"
import { age, buildStatusLabel, paneInnerWidth, versionLabel } from "../format"
import { color } from "../theme"

const dot = <span fg={color.faint}>{" · "}</span>

/** Doop frame 01 · Builds (home). */
export function BuildsScreen({ deck, selected, cols }: { deck: Deck; selected: number; cols: number }) {
  const { project } = deck
  const local = deck.runners.find((r) => r.kind === "local")
  const remote = deck.runners.find((r) => r.kind === "ssh")
  const columns: Column<Build>[] = [
    { header: "#", text: (b) => String(b.id) },
    { header: "OS", text: (b) => (b.os === "ios" ? "iOS" : "AND"), render: (b) => <Platform os={b.os} /> },
    { header: "Profile", text: (b) => b.profile },
    { header: "Version", text: versionLabel },
    {
      header: "Status",
      text: (b) => `x ${buildStatusLabel(b)}`,
      render: (b) => <Status state={b.state} label={buildStatusLabel(b)} />,
    },
    { header: "Runner", text: (b) => b.runner },
    { header: "By", text: (b) => `x ${b.by.name}`, render: (b) => <Actor kind={b.by.kind} name={b.by.name} /> },
    { header: "Age", text: (b) => age(b.createdAt, deck.now), align: "right" },
  ]
  return (
    <>
      <Pane title="Project">
        <text fg={color.muted}>
          <span fg={color.ink} attributes={TextAttributes.BOLD}>
            {project.name}
          </span>
          {dot}
          {project.bundleId}
          {dot}
          {`Expo SDK ${project.sdk}`}
          {dot}
          {`v${project.version} (build ${project.buildNumber})`}
        </text>
        <text fg={color.muted}>
          {"runner "}
          <span fg={color.ink}>{local?.id ?? "none"}</span>
          {local
            ? ` ${local.os === "macos" ? "macOS" : "Linux"} ${local.osVersion}${local.xcode ? ` · Xcode ${local.xcode}` : ""}`
            : ""}
          {remote ? (
            <>
              {dot}
              {"remote "}
              <span fg={color.ink}>{remote.id}</span>
              {` ${remote.cores} cores`}
            </>
          ) : null}
        </text>
      </Pane>
      <Pane title={`Builds (${deck.builds.length})`} focused>
        <Table columns={columns} rows={deck.builds} selected={selected} width={paneInnerWidth(cols)} nameColumn={2} />
      </Pane>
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
  ["?", "Keys"],
] as const
