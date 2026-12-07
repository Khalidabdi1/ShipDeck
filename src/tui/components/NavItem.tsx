import { color } from "../theme"

export type NavCount = number | "!"

/** `focused`: the sidebar holds the keyboard, so the active item's bar lights up (torlink). */
export function NavItem({
  label,
  count,
  active = false,
  focused = false,
}: {
  label: string
  count?: NavCount
  active?: boolean
  focused?: boolean
}) {
  return (
    <text>
      <span fg={focused ? color.accent : color.muted}>{active ? "▌ " : "  "}</span>
      <span fg={active ? color.accent : color.muted}>{label}</span>
      {count !== undefined && <span fg={color.faint}>{` (${count})`}</span>}
    </text>
  )
}
