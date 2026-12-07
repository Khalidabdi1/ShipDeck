import { color } from "../theme"

export type NavCount = number | "!"

export function NavItem({ label, count, active = false }: { label: string; count?: NavCount; active?: boolean }) {
  return (
    <text>
      <span fg={color.muted}>{active ? "▌ " : "  "}</span>
      <span fg={active ? color.accent : color.muted}>{label}</span>
      {count !== undefined && <span fg={color.faint}>{` (${count})`}</span>}
    </text>
  )
}
