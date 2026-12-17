/**
 * Apple's minimum Xcode for App Store uploads (https://developer.apple.com/support/upcoming-requirements/):
 * Xcode 26 since 28 April 2026, Xcode 27 (iOS 27 SDK) from April 2027, per ITMS-90725. ShipDeck warns
 * and lets the upload go ahead; Apple is the one that rejects it.
 */
const schedule = [
  { from: new Date("2027-04-01T00:00:00Z"), major: 27, label: "April 2027" },
  { from: new Date("2026-04-28T00:00:00Z"), major: 26, label: "28 April 2026" },
] as const

export function xcodeRequirement(xcodeVersion: string, now = new Date()) {
  const current = schedule.find((rule) => now >= rule.from)
  const required = current?.major ?? 16
  const upcoming = [...schedule].reverse().find((rule) => now < rule.from)
  const major = Number(xcodeVersion.trim().match(/^(?:Xcode\s+)?(\d+)(?=\.|\s|$)/i)?.[1] ?? Number.NaN)
  const found = Number.isNaN(major)
    ? "no Xcode version"
    : `Xcode ${xcodeVersion
        .trim()
        .split(/\r?\n/)[0]
        ?.replace(/^Xcode\s+/i, "")}`
  const ok = !Number.isNaN(major) && major >= required
  const message = `App Store uploads require Xcode ${required}+ (ITMS-90725). Found ${found}.`
  /** Set when this Xcode passes today but not after the next rule starts. */
  const nextWarning =
    ok && upcoming && major < upcoming.major
      ? `App Store needs Xcode ${upcoming.major} from ${upcoming.label}`
      : undefined
  return { ok, required, message, nextWarning }
}
