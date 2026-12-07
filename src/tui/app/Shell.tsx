import type { ReactNode } from "react"
import { KeyHints, NavItem, Rule, Wordmark } from "../components"
import type { NavCount } from "../components/NavItem"
import { color, layout } from "../theme"
import { SECTIONS, type SectionId } from "./sections"

export type Hint = readonly [key: string, label: string]

export interface Flash {
  tone: "ok" | "info" | "warn" | "err"
  text: string
}

export function Footer({ hints, flash }: { hints: readonly Hint[]; flash?: Flash }) {
  return flash ? (
    <text fg={color[flash.tone]} height={1} flexShrink={0} wrapMode="none" truncate>
      {flash.text}
    </text>
  ) : (
    <KeyHints hints={hints} />
  )
}

export interface ShellProps {
  section: SectionId
  /** Counts shown after a section label, e.g. { builds: 1 } renders "Builds (1)" */
  counts: Partial<Record<SectionId, NavCount>>
  hints: readonly Hint[]
  flash?: Flash
  children: ReactNode
  overlay?: ReactNode
  mode?: "deck" | "setup" | "reference"
  /** The sidebar holds the keyboard (← or esc from the content). */
  sidebarFocused?: boolean
}

/**
 * The frame every Doop screen shares: wordmark, rule, sidebar + main column, key hints.
 * Spacing follows the Doop frames: 4-column side padding, one empty row between blocks.
 */
export function Shell({
  section,
  counts,
  hints,
  flash,
  children,
  overlay,
  mode = "deck",
  sidebarFocused = false,
}: ShellProps) {
  if (mode !== "deck") {
    return (
      <box flexDirection="column" width="100%" height="100%" backgroundColor={color.ground} paddingX={4} paddingTop={1}>
        {mode === "setup" && (
          <>
            <Wordmark />
            <box height={1} flexShrink={0} />
            <Rule />
            <box height={1} flexShrink={0} />
          </>
        )}
        <box flexDirection="column" flexGrow={1} flexShrink={1}>
          {children}
        </box>
        {(flash || hints.length > 0) && (
          <>
            <box height={1} flexShrink={0} />
            <box alignItems="center" flexDirection="column" width="100%" flexShrink={0}>
              <Footer hints={hints} flash={flash} />
            </box>
            <box height={1} flexShrink={0} />
          </>
        )}
      </box>
    )
  }
  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={color.ground} paddingX={4} paddingTop={1}>
      <Wordmark />
      <box height={1} />
      <Rule />
      <box height={1} />
      <box flexDirection="row" flexGrow={1} flexShrink={1}>
        <box flexDirection="column" width={layout.sidebar} flexShrink={0} opacity={overlay ? 0 : 1}>
          {SECTIONS.map((s) => (
            <box key={s.id} flexDirection="column">
              {"groupStart" in s && s.groupStart ? <box height={1} /> : null}
              <NavItem label={s.label} count={counts[s.id]} active={s.id === section} focused={sidebarFocused} />
            </box>
          ))}
        </box>
        <box width={layout.gutter} flexShrink={0} />
        <box flexDirection="column" flexGrow={1} flexShrink={1} gap={layout.paneGap} opacity={overlay ? 0 : 1}>
          {children}
        </box>
        {overlay && (
          <box
            position="absolute"
            top={0}
            right={0}
            bottom={0}
            left={0}
            alignItems="center"
            justifyContent="center"
            zIndex={1}
          >
            <box position="absolute" top={0} right={0} bottom={0} left={0} flexDirection="row" gap={layout.gutter}>
              <box width={layout.sidebar} flexShrink={0} border borderStyle="rounded" borderColor={color.surface} />
              <box flexGrow={1} border borderStyle="rounded" borderColor={color.surface} />
            </box>
            {overlay}
          </box>
        )}
      </box>
      <box height={1} />
      <Footer hints={hints} flash={flash} />
      <box height={1} />
    </box>
  )
}
