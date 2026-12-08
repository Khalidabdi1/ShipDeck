interface CommandOptions {
  stdin: "ignore" | Blob
  stdout: "pipe"
  stderr: "pipe"
  timeout: number
  killSignal: "SIGKILL"
  env?: Record<string, string | undefined>
  cwd?: string
}

export type SigningSpawn = (
  argv: string[],
  options: CommandOptions,
) => {
  exited: Promise<number>
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
}

export const signingSpawn: SigningSpawn = (argv, options) => Bun.spawn(argv, options)

export function startCommand(
  spawn: SigningSpawn,
  label: string,
  argv: string[],
  options: { input?: string; env?: CommandOptions["env"]; cwd?: string; timeout?: number } = {},
) {
  try {
    return spawn(argv, {
      stdin: options.input === undefined ? "ignore" : new Blob([options.input]),
      stdout: "pipe",
      stderr: "pipe",
      timeout: options.timeout ?? 60_000,
      killSignal: "SIGKILL",
      env: options.env,
      cwd: options.cwd,
    })
  } catch {
    throw new Error(`Could not start ${label}.`)
  }
}

/** Strip child diagnostics from signing errors, where they can contain credentials or argv. */
export async function runCommand(
  spawn: SigningSpawn,
  label: string,
  argv: string[],
  options?: Parameters<typeof startCommand>[3],
): Promise<string> {
  const child = startCommand(spawn, label, argv, options)
  try {
    const [code, stdout] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      child.stderr.pipeTo(new WritableStream()),
    ])
    if (code === 0) return stdout
  } catch {
    // Child errors can include command arguments.
  }
  throw new Error(`${label} failed.`)
}
