import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"
import { type ReactNode, useState } from "react"
import type { Deck } from "../../core/model"
import { buildStatusLabel, versionLabel } from "../format"
import { BuildsScreen, buildsHints } from "../screens/Builds"
import { layout } from "../theme"
import { CompactShell } from "./CompactShell"
import { type Hint, Shell } from "./Shell"
import { SECTIONS, type SectionId, sectionByKey } from "./sections"

export interface AppProps {
  deck: Deck
  initialSection?: SectionId
}

interface View {
  node: ReactNode
  hints: readonly Hint[]
  /** Rows the cursor can move over */
  rows: number
}

/** The interactive deck: sidebar navigation, per-section cursor, and the screen for each section. */
export function App({ deck, initialSection = "builds" }: AppProps) {
  const renderer = useRenderer()
  const { width } = useTerminalDimensions()
  const [section, setSection] = useState<SectionId>(initialSection)
  const [cursor, setCursor] = useState<Partial<Record<SectionId, number>>>({})
  const sel = cursor[section] ?? 0

  const view = viewFor(section, deck, sel, width)

  useKeyboard((key) => {
    if (key.name === "q" || (key.ctrl && key.name === "c")) {
      renderer.destroy()
      return
    }
    const jump = sectionByKey(key.name)
    if (jump) return setSection(jump)
    if (key.name === "up" || key.name === "k") return setCursor((c) => ({ ...c, [section]: Math.max(0, sel - 1) }))
    if (key.name === "down" || key.name === "j")
      return setCursor((c) => ({ ...c, [section]: Math.min(Math.max(0, view.rows - 1), sel + 1) }))
    if (key.name === "tab") {
      const i = SECTIONS.findIndex((s) => s.id === section)
      const next = SECTIONS[(i + (key.shift ? SECTIONS.length - 1 : 1)) % SECTIONS.length]
      if (next) setSection(next.id)
    }
  })

  const counts = sidebarCounts(deck)
  if (width < layout.compactBelow) {
    const running = deck.builds.filter((b) => b.state === "running").length
    return (
      <CompactShell
        section={section}
        projectLine={`${deck.project.displayPath.split("/").pop()} · ${deck.project.version} (${deck.project.buildNumber})`}
        running={running}
        hints={[
          ["1-9", "Section"],
          ["n", "New"],
          ["enter", "Logs"],
          ["r", "Retry"],
          ["?", "More"],
        ]}
      >
        {view.node}
      </CompactShell>
    )
  }
  return (
    <Shell section={section} counts={counts} hints={view.hints}>
      {view.node}
    </Shell>
  )
}

/** Sidebar counts: things that need attention or are running (Doop: Builds (1), Agents (3), Runners (2)). */
export function sidebarCounts(deck: Deck): Partial<Record<SectionId, number>> {
  const counts: Partial<Record<SectionId, number>> = {}
  const running = deck.builds.filter((b) => b.state === "running").length
  if (running) counts.builds = running
  if (deck.agents.length) counts.agents = deck.agents.length
  if (deck.runners.length) counts.runners = deck.runners.length
  const devices = deck.devices.length
  if (devices) counts.devices = devices
  return counts
}

function viewFor(section: SectionId, deck: Deck, sel: number, width: number): View {
  switch (section) {
    case "builds":
      return {
        node: <BuildsScreen deck={deck} selected={sel} cols={width} />,
        hints: buildsHints,
        rows: deck.builds.length,
      }
    default:
      return { node: null, hints: [["?", "Keys"]], rows: 0 }
  }
}

// Re-exported for the headless list command so both views agree on wording.
export { buildStatusLabel, versionLabel }
