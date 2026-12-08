/** Every platform ShipDeck ships a binary for. `pkg` is the npm package suffix. */
export interface Target {
  pkg: string
  bun: string
  os: "darwin" | "linux" | "win32"
  cpu: "arm64" | "x64"
  libc?: "glibc" | "musl"
}

export const TARGETS: Target[] = [
  { pkg: "darwin-arm64", bun: "bun-darwin-arm64", os: "darwin", cpu: "arm64" },
  { pkg: "darwin-x64", bun: "bun-darwin-x64", os: "darwin", cpu: "x64" },
  { pkg: "linux-x64", bun: "bun-linux-x64", os: "linux", cpu: "x64", libc: "glibc" },
  { pkg: "linux-arm64", bun: "bun-linux-arm64", os: "linux", cpu: "arm64", libc: "glibc" },
  { pkg: "linux-x64-musl", bun: "bun-linux-x64-musl", os: "linux", cpu: "x64", libc: "musl" },
  { pkg: "linux-arm64-musl", bun: "bun-linux-arm64-musl", os: "linux", cpu: "arm64", libc: "musl" },
  // npm's spam filter refuses the name shipdeck-cli-win32-x64, so Windows uses "windows".
  { pkg: "windows-x64", bun: "bun-windows-x64", os: "win32", cpu: "x64" },
]

export const LAUNCHER = "shipdeck-cli"
export const platformPackage = (t: Target) => `${LAUNCHER}-${t.pkg}`
