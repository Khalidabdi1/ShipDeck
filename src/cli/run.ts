import pkg from "../../package.json" with { type: "json" }

export const VERSION: string = pkg.version

export async function run(argv: string[]): Promise<number> {
  const [cmd] = argv
  if (cmd === "--version" || cmd === "-v") {
    console.log(VERSION)
    return 0
  }
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log("shipdeck: self-hosted EAS for Expo. Run `shipdeck` in an Expo project to open the deck.")
    return 0
  }
  console.error("The deck is not built yet.")
  return 1
}
