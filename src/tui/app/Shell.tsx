import type { ReactNode } from "react"
import { KeyHints, NavItem, Rule, Wordmark } from "../components"
import type { NavCount } from "../components/NavItem"
import { color, layout } from "../theme"
import { SECTIONS, type SectionId } from "./sections"

export type Hint = readonly [key: string, label: string]

export interface ShellProps {
  section: SectionId
  /** Counts shown after a section label, e.g. { builds: 1 } renders "Builds (1)" */
  counts: Partial<Record<SectionId, NavCount>>
  hints: readonly Hint[]
  children: ReactNode
}

/**
 * The frame every Doop screen shares: wordmark, rule, sidebar + main column, key hints.
 * Spacing follows the Doop frames: 4-column side padding, one empty row between blocks.
 */
export function Shell({ section, counts, hints, children }: ShellProps) {
  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={color.ground} paddingX={4} paddingTop={1}>
      <Wordmark />
      <box height={1} />
      <Rule />
      <box height={1} />
      <box flexDirection="row" flexGrow={1} flexShrink={1}>
        <box flexDirection="column" width={layout.sidebar} flexShrink={0}>
          {SECTIONS.map((s) => (
            <box key={s.id} flexDirection="column">
              {"groupStart" in s && s.groupStart ? <box height={1} /> : null}
              <NavItem label={s.label} count={counts[s.id]} active={s.id === section} />
            </box>
          ))}
        </box>
        <box width={layout.gutter} flexShrink={0} />
        <box flexDirection="column" flexGrow={1} flexShrink={1} gap={layout.paneGap}>
          {children}
        </box>
      </box>
      <box height={1} />
      <KeyHints hints={hints} />
      <box height={1} />
    </box>
  )
}
