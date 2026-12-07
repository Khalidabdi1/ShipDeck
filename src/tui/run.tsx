import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import type { Deck } from "../core/model"
import { App } from "./app/App"
import { color } from "./theme"

/** Opens the deck in the terminal and resolves when the user quits. */
export async function openDeck(deck: Deck): Promise<void> {
  const renderer = await createCliRenderer({ exitOnCtrlC: false, targetFps: 30, backgroundColor: color.ground })
  renderer.setTerminalTitle(`shipdeck — ${deck.project.displayPath}`)
  const root = createRoot(renderer)
  root.render(<App deck={deck} />)
  await new Promise<void>((resolve) => renderer.on("destroy", () => resolve()))
}
