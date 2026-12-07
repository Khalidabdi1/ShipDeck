import { color } from "../theme"

export function Actor({ kind, name }: { kind: "agent" | "ci" | "human"; name: string }) {
  if (kind === "human") {
    return (
      <text>
        <span fg={color.faint}>{"@ "}</span>
        <span fg={color.ink}>{name}</span>
      </text>
    )
  }

  return <text fg={kind === "agent" ? color.accent : color.info}>{`${kind === "agent" ? "◆" : "◇"} ${name}`}</text>
}
