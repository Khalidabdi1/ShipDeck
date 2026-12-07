import type { ReactNode } from "react"
import { Rule, Status } from "../components"
import { color } from "../theme"
import { type Flash, Footer, type Hint } from "./Shell"
import { SECTIONS, type SectionId } from "./sections"

/** Shorter labels so nine numbered tabs fit in 80 columns (Doop frame 15). */
const SHORT: Partial<Record<SectionId, string>> = { credentials: "Creds" }

export interface CompactShellProps {
  section: SectionId
  projectLine: string
  running: number
  hints: readonly Hint[]
  flash?: Flash
  children: ReactNode
  overlay?: ReactNode
  /** The tab bar holds the keyboard (it stands in for the sidebar). */
  sidebarFocused?: boolean
}

/**
 * Doop frame 15: under 100 columns the wordmark becomes a text header, the sidebar becomes
 * numbered tabs, and screens drop their lower-priority columns.
 */
export function CompactShell({
  section,
  projectLine,
  running,
  hints,
  flash,
  children,
  overlay,
  sidebarFocused = false,
}: CompactShellProps) {
  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={color.ground} paddingX={1} paddingTop={1}>
      <box flexDirection="row">
        <text>
          <span fg={color.accent}>
            <b>SHIPDECK</b>
          </span>
          <span fg={color.muted}>{`  ${projectLine}`}</span>
        </text>
        <box flexGrow={1} />
        {running > 0 ? <Status state="running" label={`${running} building`} /> : null}
      </box>
      <box height={1} />
      <text>
        {SECTIONS.map((s, i) => {
          const on = s.id === section
          return (
            <span key={s.id}>
              <span fg={on ? color.accent : color.faint}>{`${i > 0 ? "  " : ""}${i + 1}`}</span>
              <span fg={on ? color.accent : color.muted} bg={on && sidebarFocused ? color.line : undefined}>
                {on ? <b>{SHORT[s.id] ?? s.label}</b> : (SHORT[s.id] ?? s.label)}
              </span>
            </span>
          )
        })}
      </text>
      <box height={1} />
      <Rule />
      <box height={1} />
      <box flexDirection="column" flexGrow={1} flexShrink={1} gap={1}>
        <box flexDirection="column" flexGrow={1} gap={1} opacity={overlay ? 0 : 1}>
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
