import { type CapturedFrame, type RGBA, TextAttributes } from "@opentui/core"

/**
 * Turns a captured terminal frame into an SVG, so a screen can be compared with its Doop frame
 * pixel for pixel. Block and box-drawing characters are drawn as shapes, so they join up the way
 * they do in a real terminal; everything else is monospace text.
 */
const CELL_W = 9
const CELL_H = 20

function hex(c: RGBA): string | null {
  const [r, g, b, a] = c.toInts()
  if (a === 0) return null
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

// Which half-cell edges each box-drawing character connects: up, right, down, left.
const BOX: Record<string, [number, number, number, number]> = {
  "─": [0, 1, 0, 1],
  "│": [1, 0, 1, 0],
  "┌": [0, 1, 1, 0],
  "┐": [0, 0, 1, 1],
  "└": [1, 1, 0, 0],
  "┘": [1, 0, 0, 1],
  "├": [1, 1, 1, 0],
  "┤": [1, 0, 1, 1],
  "┬": [0, 1, 1, 1],
  "┴": [1, 1, 0, 1],
  "┼": [1, 1, 1, 1],
}
const ROUND: Record<string, string> = { "╭": "rd", "╮": "ld", "╰": "ru", "╯": "lu" }

export function frameToSvg(frame: CapturedFrame, background = "#0a0810"): string {
  const W = frame.cols * CELL_W
  const H = frame.rows * CELL_H
  const out: string[] = [`<rect width="${W}" height="${H}" fill="${background}"/>`]
  frame.lines.forEach((line, row) => {
    let col = 0
    const y = row * CELL_H
    for (const span of line.spans) {
      const fg = hex(span.fg) ?? "#ddd8ea"
      const bg = hex(span.bg)
      const chars = [...span.text]
      if (bg)
        out.push(`<rect x="${col * CELL_W}" y="${y}" width="${span.width * CELL_W}" height="${CELL_H}" fill="${bg}"/>`)
      let text = ""
      let textStart = col
      const flush = () => {
        if (text.trim()) {
          const bold = span.attributes & TextAttributes.BOLD ? ' font-weight="700"' : ""
          out.push(
            `<text x="${textStart * CELL_W}" y="${y + 14.5}" fill="${fg}"${bold} textLength="${text.length * CELL_W}" lengthAdjust="spacingAndGlyphs" xml:space="preserve">${esc(text)}</text>`,
          )
        }
        text = ""
      }
      for (const ch of chars) {
        const x = col * CELL_W
        const shape = drawShape(ch, x, y, fg)
        if (shape) {
          flush()
          out.push(shape)
          textStart = col + 1
        } else {
          if (!text) textStart = col
          text += ch
        }
        col++
      }
      flush()
    }
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="JetBrains Mono, Menlo, monospace" font-size="14" shape-rendering="crispEdges">${out.join("")}</svg>`
}

function drawShape(ch: string, x: number, y: number, fg: string): string | null {
  const half = CELL_H / 2
  if (ch === "█") return `<rect x="${x}" y="${y}" width="${CELL_W}" height="${CELL_H}" fill="${fg}"/>`
  if (ch === "▀") return `<rect x="${x}" y="${y}" width="${CELL_W}" height="${half}" fill="${fg}"/>`
  if (ch === "▄") return `<rect x="${x}" y="${y + half}" width="${CELL_W}" height="${half}" fill="${fg}"/>`
  if (ch === "▌") return `<rect x="${x}" y="${y}" width="${CELL_W / 2}" height="${CELL_H}" fill="${fg}"/>`
  const cx = x + CELL_W / 2
  const cy = y + half
  const box = BOX[ch]
  if (box) {
    const [u, r, d, l] = box
    const p: string[] = []
    if (u) p.push(`M${cx} ${y}V${cy}`)
    if (d) p.push(`M${cx} ${cy}V${y + CELL_H}`)
    if (l) p.push(`M${x} ${cy}H${cx}`)
    if (r) p.push(`M${cx} ${cy}H${x + CELL_W}`)
    return `<path d="${p.join("")}" stroke="${fg}" stroke-width="1.5" fill="none"/>`
  }
  const round = ROUND[ch]
  if (round) {
    const hx = round[0] === "r" ? x + CELL_W : x
    const vy = round[1] === "d" ? y + CELL_H : y
    return `<path d="M${hx} ${cy}Q${cx} ${cy} ${cx} ${vy}" stroke="${fg}" stroke-width="1.5" fill="none" shape-rendering="geometricPrecision"/>`
  }
  if (ch === "▎") return `<rect x="${x}" y="${y}" width="${CELL_W / 4}" height="${CELL_H}" fill="${fg}"/>`
  return null
}
