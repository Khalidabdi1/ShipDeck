/**
 * Shifted symbols on a US layout. With the kitty keyboard protocol (Ghostty, kitty, WezTerm,
 * iTerm2), a terminal that doesn't report alternate keys sends "?" as `/` + shift (`ESC[47;2u`),
 * so `key.name` and `key.sequence` are both "/". Legacy terminals send "?" itself.
 */
const shifted: Record<string, string> = {
  "1": "!",
  "2": "@",
  "3": "#",
  "4": "$",
  "5": "%",
  "6": "^",
  "7": "&",
  "8": "*",
  "/": "?",
  "=": "+",
  "-": "_",
}

/** The key's name, with a shifted symbol resolved to the character it types ("?" for shift+/). */
export function keyName(key: { name: string; sequence: string; shift: boolean }): string {
  if (key.sequence.length === 1 && Object.values(shifted).includes(key.sequence)) return key.sequence
  if (key.shift && shifted[key.name]) return shifted[key.name] ?? key.name
  return key.name
}
