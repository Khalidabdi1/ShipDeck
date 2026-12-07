// Renders a screen in the in-memory test renderer and writes a PNG next to the SVG, for comparing
// with the Doop frame. Usage: bun scripts/preview.tsx <name> [width] [height]
import { mkdirSync, writeFileSync } from "node:fs"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { frameToSvg } from "../test/support/svg"
import { previews } from "./previews"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false
const name = process.argv[2] ?? "wordmark"
const entry = previews[name]
if (!entry) throw new Error(`Unknown preview "${name}". Known: ${Object.keys(previews).join(", ")}`)
const width = Number(process.argv[3] ?? entry.width)
const height = Number(process.argv[4] ?? entry.height)
const setup = await testRender(entry.node(), { width, height })
await setup.renderOnce()
await setup.renderOnce()
const dir = process.env.PREVIEW_DIR ?? "dist/preview"
mkdirSync(dir, { recursive: true })
const file = `${dir}/${name}.svg`
writeFileSync(file, frameToSvg(setup.captureSpans()))
console.log(setup.captureCharFrame())
console.log(file)
await act(async () => {
  await setup.dispose()
})
