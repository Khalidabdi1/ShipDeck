import { color } from "../theme"

export function Platform({ os }: { os: "ios" | "android" }) {
  return os === "ios" ? <text fg={color.info}>iOS</text> : <text fg={color.ok}>AND</text>
}
