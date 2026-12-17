import { dirname, isAbsolute, join, relative, sep } from "node:path"

export function displayPath(root: string, slug: string | undefined, home: string): string {
  if (root === home) return "~"
  const path = slug ? join(dirname(root), slug) : root
  const fromHome = relative(home, path)
  if (fromHome === ".." || fromHome.startsWith(`..${sep}`) || isAbsolute(fromHome)) return path
  return fromHome ? `~${sep}${fromHome}` : "~"
}

export function buildNumber(value: string | number | undefined): number | undefined {
  if (typeof value === "string" && !/^\d+$/.test(value.trim())) return undefined
  const num = Number(value)
  return Number.isSafeInteger(num) && num > 0 ? num : undefined
}
