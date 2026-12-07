/** The sidebar, in Doop order. Number keys 1–9 jump to each section. */
export const SECTIONS = [
  { id: "builds", label: "Builds" },
  { id: "submit", label: "Submit" },
  { id: "updates", label: "Updates" },
  { id: "credentials", label: "Credentials" },
  { id: "env", label: "Env" },
  { id: "devices", label: "Devices" },
  { id: "agents", label: "Agents", groupStart: true },
  { id: "runners", label: "Runners" },
  { id: "config", label: "Config" },
] as const

export type SectionId = (typeof SECTIONS)[number]["id"]

export function sectionByKey(key: string): SectionId | undefined {
  const n = Number(key)
  if (!Number.isInteger(n) || n < 1 || n > SECTIONS.length) return undefined
  return SECTIONS[n - 1]?.id
}
