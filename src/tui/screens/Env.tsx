import { TextAttributes } from "@opentui/core"
import type { EnvVar } from "../../core/model"
import { type Column, Notice, Pane, Table } from "../components"
import { ellipsize } from "../format"
import { color } from "../theme"

const ALL_PROFILES = "all profiles"

export function envRows(env: EnvVar[], profile: string | null): EnvVar[] {
  return env.filter((entry) =>
    profile === null ? Object.values(entry.values).some((value) => value !== null) : entry.values[profile] != null,
  )
}

function envValue(entry: EnvVar, profile: string | null, revealed: boolean): string {
  const mask = (value: string) => {
    if (revealed || !entry.secret) return value
    return value.length > 4 ? `••••••••••••${value.slice(-4)}` : "••••••••••••"
  }

  if (profile !== null) return mask(entry.values[profile] ?? "")
  const values = Object.entries(entry.values).filter((pair): pair is [string, string] => pair[1] !== null)
  if (values.every(([, value]) => value === values[0]?.[1])) return mask(values[0]?.[1] ?? "")
  return values.map(([name, value]) => `${name}=${mask(value)}`).join(" · ")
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
  width,
}: {
  env: EnvVar[]
  profiles: string[]
  profile: string | null
  selected: number
  revealed?: string
  width: number
}) {
  const columns: Column<EnvVar>[] = [
    { header: "Name", width: 26, text: (entry) => entry.name },
    {
      header: "Value",
      width: 24,
      text: (entry) => envValue(entry, profile, revealed === entry.name),
      render: (entry, _, width) => (
        <text fg={entry.secret ? color.faint : color.ink} wrapMode="none">
          {ellipsize(envValue(entry, profile, revealed === entry.name), width)}
        </text>
      ),
    },
    {
      header: "Kind",
      width: 8,
      text: (entry) => (entry.secret ? "secret" : "public"),
      render: (entry) => <text fg={entry.secret ? color.warn : color.ok}>{entry.secret ? "secret" : "public"}</text>,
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
  ["?", "Keys"],
] as const
