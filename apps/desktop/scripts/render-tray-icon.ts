/**
 * Render the Windows tray icon with an enlarged whale from `resources/icon-windows.svg`.
 *
 * The tray shows the icon at 16 logical pixels, so Windows picks one of the
 * bundled bitmaps by display scale. Each size is rasterized from the vector
 * source separately instead of downscaling one large bitmap, which keeps edges
 * crisp at every scale. The committed `resources/tray-windows.ico` is the output;
 * rerun `pnpm run render:tray-icon` in `apps/desktop` after changing the vector source.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

/** Bitmap edge lengths bundled in the tray icon: 16 px at 100 % through 400 % display scale. */
export const TRAY_ICON_SIZES = [16, 20, 24, 32, 40, 48, 64] as const

/** Vector source and committed output of the tray icon. */
export const TRAY_ICON_PATHS = {
  source: fileURLToPath(new URL('../resources/icon-windows.svg', import.meta.url)),
  output: fileURLToPath(new URL('../resources/tray-windows.ico', import.meta.url)),
} as const

/** macOS menu bar template bitmaps: 16 pt at 1x and 32 pt for Retina displays. */
export const TRAY_TEMPLATE_EDGES = [16, 32] as const

/** Vector source and committed outputs of the macOS menu bar template icon. */
export const TRAY_TEMPLATE_PATHS = {
  source: fileURLToPath(new URL('../resources/icon-windows.svg', import.meta.url)),
  output: fileURLToPath(new URL('../resources/tray-macos.png', import.meta.url)),
  output2x: fileURLToPath(new URL('../resources/tray-macos@2x.png', import.meta.url)),
} as const

/** The glyph's bounding box in the vector source, used as the template viewBox. */
const TEMPLATE_VIEWBOX = { x: 120, y: 230, width: 910, height: 700 } as const

/** Coordinate space of the vector source; sharp's SVG density is scaled against it. */
const SOURCE_EDGE = 1024
const SOURCE_DENSITY = 72
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ICON_DIRECTORY_BYTES = 6
const ICON_ENTRY_BYTES = 16

/** One bitmap of an icon file. */
export interface IcoEntry {
  readonly size: number
  /** Complete PNG stream; Windows Vista and later read PNG-compressed entries directly. */
  readonly png: Buffer
}

/**
 * Pack PNG bitmaps into one ICO file.
 * @param entries - Bitmaps in ascending size; each PNG must be square with the declared edge.
 * @returns the ICO bytes.
 */
export function packIco(entries: readonly IcoEntry[]): Buffer {
  const header = Buffer.alloc(ICON_DIRECTORY_BYTES + ICON_ENTRY_BYTES * entries.length)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  let offset = header.length
  entries.forEach((entry, index) => {
    if (entry.size < 1 || entry.size > 256) throw new Error(`tray icon: unsupported bitmap edge ${String(entry.size)}`)
    const { width, height } = pngDimensions(entry.png)
    if (width !== entry.size || height !== entry.size) {
      throw new Error(`tray icon: bitmap ${String(index)} is ${String(width)}x${String(height)}, expected ${String(entry.size)}`)
    }
    const at = ICON_DIRECTORY_BYTES + ICON_ENTRY_BYTES * index
    // 256 px is encoded as 0 in the one-byte edge fields.
    header.writeUInt8(entry.size % 256, at)
    header.writeUInt8(entry.size % 256, at + 1)
    header.writeUInt8(0, at + 2)
    header.writeUInt8(0, at + 3)
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(entry.png.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += entry.png.length
  })
  return Buffer.concat([header, ...entries.map(entry => entry.png)])
}

/**
 * Read the bitmaps back out of one ICO file.
 * @param ico - Bytes written by {@link packIco} or another PNG-entry ICO producer.
 * @returns entries in directory order, each PNG checked against its declared edge.
 */
export function unpackIco(ico: Buffer): IcoEntry[] {
  if (ico.length < ICON_DIRECTORY_BYTES || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) {
    throw new Error('tray icon: not an ICO file')
  }
  const count = ico.readUInt16LE(4)
  return Array.from({ length: count }, (_, index) => {
    const at = ICON_DIRECTORY_BYTES + ICON_ENTRY_BYTES * index
    const declared = ico.readUInt8(at)
    const size = declared === 0 ? 256 : declared
    const length = ico.readUInt32LE(at + 8)
    const offset = ico.readUInt32LE(at + 12)
    const png = ico.subarray(offset, offset + length)
    const { width, height } = pngDimensions(png)
    if (width !== size || height !== size) throw new Error(`tray icon: entry ${String(index)} declares ${String(size)} but holds ${String(width)}x${String(height)}`)
    return { size, png }
  })
}

/**
 * Rasterize the vector source at each tray size.
 * @param svg - SVG document with a 1024-unit square viewBox and a `tray-glyph` group.
 * @param sizes - Bitmap edges to render.
 * @returns PNG entries in the given order.
 */
export async function renderTrayIconEntries(svg: Buffer, sizes: readonly number[] = TRAY_ICON_SIZES): Promise<IcoEntry[]> {
  const source = svg.toString('utf8')
  const glyph = '<g id="tray-glyph"'
  if (!source.includes(glyph)) throw new Error('tray icon: SVG requires a tray-glyph group')
  // Scale around the application tile center, retaining its background and the whale's aspect ratio.
  const tray = Buffer.from(source.replace(glyph, `${glyph} transform="translate(552 544) scale(1.2) translate(-552 -544)"`))
  return Promise.all(sizes.map(async size => ({
    size,
    png: await sharp(tray, { density: SOURCE_DENSITY * size / SOURCE_EDGE }).resize(size, size).png().toBuffer(),
  })))
}

/**
 * Build a black-on-transparent document containing only the whale glyph, the form macOS
 * menu bar template images expect: the system derives the color from the alpha channel.
 * @param svg - SVG document with a 1024-unit square viewBox and a `tray-glyph` group.
 * @returns An SVG document cropped to the glyph bounding box with a black fill.
 */
export function trayTemplateSvg(svg: Buffer): Buffer {
  const source = svg.toString('utf8')
  const group = /<g id="tray-glyph"[^>]*>([\s\S]*?)<\/g>/.exec(source)?.[1]
  const path = group?.match(/<path\b[^>]*\/>/)?.[0]
  if (path === undefined) throw new Error('tray icon: SVG requires a tray-glyph path')
  const { x, y, width, height } = TEMPLATE_VIEWBOX
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="${String(x)} ${String(y)} ${String(width)} ${String(height)}">${path.replace(/\sfill="[^"]*"/g, ' fill="#000000"')}</svg>`)
}

/**
 * Rasterize the macOS template glyph at each menu bar scale.
 * @param svg - SVG document with a `tray-glyph` group.
 * @param edges - Target bitmap heights in points.
 * @returns PNG streams in the given order.
 */
export async function renderTrayTemplateEntries(svg: Buffer, edges: readonly number[] = TRAY_TEMPLATE_EDGES): Promise<Buffer[]> {
  const template = trayTemplateSvg(svg)
  const { width, height } = TEMPLATE_VIEWBOX
  return Promise.all(edges.map(async (edge) => {
    const targetWidth = Math.round(width * edge / height)
    return sharp(template, { density: SOURCE_DENSITY * edge / height }).resize(targetWidth, edge).png().toBuffer()
  }))
}

function pngDimensions(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || !png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw new Error('tray icon: bitmap is not a PNG stream')
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

async function main(): Promise<void> {
  const source = await readFile(TRAY_ICON_PATHS.source)
  const entries = await renderTrayIconEntries(source)
  await writeFile(TRAY_ICON_PATHS.output, packIco(entries))
  console.info(`tray icon: wrote ${TRAY_ICON_PATHS.output} with ${entries.map(entry => String(entry.size)).join(', ')} px bitmaps`)
  const templates = await renderTrayTemplateEntries(source)
  await writeFile(TRAY_TEMPLATE_PATHS.output, templates[0]!)
  await writeFile(TRAY_TEMPLATE_PATHS.output2x, templates[1]!)
  console.info(`tray icon: wrote ${TRAY_TEMPLATE_PATHS.output} and ${TRAY_TEMPLATE_PATHS.output2x}`)
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) await main()
