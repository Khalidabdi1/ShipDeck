import type { BuildState, Credential } from "../../core/model"
import { type Column, Pane, Platform, Status, Table } from "../components"
import { age } from "../format"
import { color } from "../theme"

export const credentialStatus = {
  ok: { state: "ok", label: "valid" },
  expiring: { state: "queued", label: "expiring" },
  expired: { state: "failed", label: "expired" },
  missing: { state: "failed", label: "missing" },
} satisfies Record<Credential["state"], { state: BuildState; label: string }>

const monthYear = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" })

function expiry(credential: Credential, now: number): string {
  const { expiresAt, kind, state } = credential
  if (expiresAt === undefined) return state === "missing" ? "—" : "never"
  if (state === "expiring" && expiresAt >= now) {
    const remaining = age(now, expiresAt)
    if (remaining === "1d") return "in 1 day"
    return remaining.endsWith("d") ? `in ${remaining.slice(0, -1)} days` : `in ${remaining}`
  }
  return kind === "keystore" ? String(new Date(expiresAt).getUTCFullYear()) : monthYear.format(expiresAt)
}

/** Doop frame 06 · Credentials. */
export function CredentialsScreen({
  credentials,
  selected,
  width,
  now,
}: {
  credentials: Credential[]
  selected: number
  width: number
  now: number
}) {
  const columns: Column<Credential>[] = [
    { header: "", width: 5, text: (c) => c.os, render: (c) => <Platform os={c.os} /> },
    { header: "Credential", width: 34, text: (c) => [c.name, c.detail].filter(Boolean).join(" · ") },
    {
      header: "Status",
      width: 12,
      text: (c) => `x ${credentialStatus[c.state].label}`,
      render: (c) => <Status {...credentialStatus[c.state]} />,
    },
    {
      header: "Expires",
      align: "right",
      text: (c) => expiry(c, now),
      render: (c, sel) => (
        <text fg={sel ? color.accent : color.muted} wrapMode="none" truncate>
          {expiry(c, now)}
        </text>
      ),
    },
  ]

  return (
    <>
      <Pane title={`Signing (${credentials.length})`} focused>
        <Table columns={columns} rows={credentials} selected={selected} width={width} nameColumn={1} gap={2} />
      </Pane>
      <Pane title="Where they live">
        <text fg={color.muted} wrapMode="word" flexShrink={0}>
          {"Secrets stay on your machine, encrypted in "}
          <span fg={color.ink}>~/.shipdeck/vault</span>
          {" (age, key in the OS keychain)."}
        </text>
        <text fg={color.muted} wrapMode="word" flexShrink={0}>
          Runners get them per build over ssh and wipe them when the build ends. Nothing is sent to a ShipDeck server,
          because there isn’t one.
        </text>
      </Pane>
    </>
  )
}

export const credentialsHints = [
  ["↑↓", "Move"],
  ["g", "Generate"],
  ["r", "Renew"],
  ["u", "Upload file"],
  ["x", "Export"],
  ["tab", "Switch"],
  ["shift+/", "Keys"],
] as const
