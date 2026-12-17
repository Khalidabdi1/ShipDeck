import { TextAttributes } from "@opentui/core"
import { color } from "../theme"

/** Kept in step with `Framework` in src/core/model.ts. */
export type FrameworkId = "expo" | "exact" | "flutter" | "swift" | "kotlin"

const fg: Record<FrameworkId, string> = {
  expo: color.fwExpo,
  exact: color.fwExact,
  flutter: color.fwFlutter,
  swift: color.fwSwift,
  kotlin: color.fwKotlin,
}

/**
 * Doop component "Framework": a half-block bar and the short name, both in the framework's
 * identity colour. The name is always written out, so colour is never the only signal.
 * muted: faint and struck through, for a framework a runner can't build.
 */
export function Framework({ fw, muted = false }: { fw: FrameworkId; muted?: boolean }) {
  if (muted)
    return (
      <text fg={color.faint}>
        ▌<span attributes={TextAttributes.STRIKETHROUGH}>{fw}</span>
      </text>
    )
  return <text fg={fg[fw]}>▌{fw}</text>
}
