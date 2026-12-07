import { color } from "../theme"

export function Platform({ os, muted = false }: { os: "ios" | "android"; muted?: boolean }) {
  const fg = muted ? color.muted : os === "ios" ? color.info : color.ok
  return <text fg={fg}>{os === "ios" ? "iOS" : "AND"}</text>
}
