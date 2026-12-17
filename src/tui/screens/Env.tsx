import { TextAttributes } from "@opentui/core"
import type { ReactNode } from "react"
import type { EnvVar } from "../../core/model"
import { type Column, Notice, Pane, Table } from "../components"
import { ellipsize } from "../format"
import { color } from "../theme"

const ALL_PROFILES = "all profiles"

export function isSecretInProfile(entry: EnvVar, profile: string): boolean {
  return entry.secretProfiles?.includes(profile) ?? (entry.secret && entry.values[profile] != null)
}

export function envRows(env: EnvVar[], profile: string | null): EnvVar[] {
  return env.filter((entry) =>
    profile === null
      ? Object.values(entry.values).some((value) => value !== null) || Boolean(entry.secretProfiles?.length)
      : entry.values[profile] != null || isSecretInProfile(entry, profile),
  )
}

export type EnvReveal = { name: string; value?: string }

function envValue(entry: EnvVar, profile: string | null, reveal: EnvReveal | undefined): string {
  const display = (name: string, value: string | null) => {
    if (!isSecretInProfile(entry, name)) return value ?? ""
    if (reveal?.name === entry.name) return reveal.value ?? value ?? ""
    return `••••••••••••${value && value.length > 4 ? value.slice(-4) : ""}`
  }

  if (profile !== null) return display(profile, entry.values[profile] ?? null)
  const values = Object.entries(entry.values)
    .filter(([name, value]) => value !== null || isSecretInProfile(entry, name))
    .map(([name, value]) => [name, display(name, value)] as const)
  if (values.every(([, value]) => value === values[0]?.[1])) return values[0]?.[1] ?? ""
  return values.map(([name, value]) => `${name}=${value}`).join(" · ")
}

function envUsage(entry: EnvVar): string {
  return entry.used ?? (entry.name.startsWith("EXPO_PUBLIC_") ? "build+ota" : "build")
}

/** Doop frame 13 · Env. */
export function EnvScreen({
  env,
  profiles,
  profile,
  selected,
  revealed,
  footer,
  width,
}: {
  env: EnvVar[]
  profiles: string[]
  profile: string | null
  selected: number
  revealed?: EnvReveal
  footer?: ReactNode
  width: number
}) {
  const secret = (entry: EnvVar) => (profile === null ? entry.secret : isSecretInProfile(entry, profile))
  const columns: Column<EnvVar>[] = [
    { header: "Name", width: 26, text: (entry) => entry.name },
    {
      header: "Value",
      width: 24,
      text: (entry) => envValue(entry, profile, revealed),
      render: (entry, _, width) => (
        <text fg={secret(entry) ? color.faint : color.ink} wrapMode="none">
          {ellipsize(envValue(entry, profile, revealed), width)}
        </text>
      ),
    },
    {
      header: "Kind",
      width: 8,
      text: (entry) => (secret(entry) ? "secret" : "public"),
      render: (entry) => <text fg={secret(entry) ? color.warn : color.ok}>{secret(entry) ? "secret" : "public"}</text>,
    },
    {
      header: "Used",
      align: "right",
      text: envUsage,
      render: (entry, _, width) => (
        <text fg={color.muted} wrapMode="none">
          {ellipsize(envUsage(entry), width)}
        </text>
      ),
    },
  ]

  return (
    <>
      <Pane title={`Env · ${profile ?? ALL_PROFILES}`} focused>
        <box flexDirection="row" gap={2} flexShrink={0}>
          {[...profiles, null].map((name) => (
            <text
              key={name ?? ALL_PROFILES}
              fg={name === profile ? color.accent : color.muted}
              attributes={name === profile ? TextAttributes.BOLD | TextAttributes.UNDERLINE : 0}
              wrapMode="none"
              truncate
            >
              {name ?? ALL_PROFILES}
            </text>
          ))}
        </box>
        <Table
          columns={columns}
          rows={envRows(env, profile)}
          selected={selected}
          width={width}
          nameColumn={0}
          gap={2}
        />
        {footer}
      </Pane>
      <Pane title="Heads up">
        <Notice
          tone="info"
          title="EXPO_PUBLIC_* values ship inside the app"
          body="Anyone can read them from the bundle. Secrets stay in the vault and only reach the runner during a build."
        />
      </Pane>
    </>
  )
}

export const envHints = [
  ["←→", "Profile"],
  ["a", "Add"],
  ["enter", "Edit"],
  ["v", "Reveal 10s"],
  ["p", "Pull .env"],
  ["x", "Delete"],
  ["shift+/", "Keys"],
] as const
