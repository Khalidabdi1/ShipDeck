import { type CliRenderer, createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import type { Deck } from "../core/model"
import { App, type AppProps } from "./app/App"
import { color } from "./theme"

/** Give the editor the terminal until its foreground process exits. */
export async function openInEditor(renderer: CliRenderer, path: string): Promise<void> {
  await renderer.suspend()
  try {
    // $EDITOR often carries arguments ("code --wait"); split on spaces rather than run a shell.
    const editor = (process.env.VISUAL || process.env.EDITOR || "vi").trim().split(/\s+/)
    const child = Bun.spawn([...editor, path], {
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    })
    if ((await child.exited) !== 0) throw new Error("Editor exited unsuccessfully")
  } finally {
    await renderer.resume()
  }
}

/** Opens the deck in the terminal and resolves when the user quits. */
export async function openDeck(
  deck: Deck,
  options?: Pick<AppProps, "firstRun" | "onFirstRunContinue" | "onReload" | "onPauseAgent" | "readBuildLog">,
): Promise<void> {
  const renderer = await createCliRenderer({ exitOnCtrlC: false, targetFps: 30, backgroundColor: color.ground })
  renderer.setTerminalTitle(`shipdeck — ${deck.project.displayPath}`)
  const root = createRoot(renderer)
  const openEditor = deck.demo ? undefined : (path: string) => openInEditor(renderer, path)
  root.render(<App deck={deck} {...options} openEditor={openEditor} />)
  await new Promise<void>((resolve) => renderer.on("destroy", () => resolve()))
}
