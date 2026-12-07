import type { CliRenderer } from "@opentui/core"

/** Try the desktop clipboard first, then ask the terminal to handle OSC 52. */
export async function copyToClipboard(renderer: CliRenderer, text: string): Promise<boolean> {
  const commands: Partial<Record<NodeJS.Platform, string[][]>> = {
    darwin: [["pbcopy"]],
    linux: [["wl-copy"], ["xclip", "-selection", "clipboard"]],
    win32: [["clip"]],
  }

  for (const command of commands[process.platform] ?? []) {
    try {
      const child = Bun.spawn(command, {
        stdin: new Blob([text]),
        stdout: "ignore",
        stderr: "ignore",
        timeout: 2_000,
      })
      if ((await child.exited) === 0) return true
    } catch {
      // The command may be absent even on its expected platform.
    }
  }

  return renderer.copyToClipboardOSC52(text)
}
