/** Remember the primary window's size, position, and maximized state across launches. */

/** The window rectangle a previous run left behind. */
export interface SavedWindowState {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly maximized: boolean
}

/** A screen work area, in the same coordinate space as the saved rectangle. */
export interface WindowWorkArea {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The size the window keeps at all times, with the saved position only when that position is still visible. */
export interface RestoredWindowState {
  readonly width: number
  readonly height: number
  readonly x?: number
  readonly y?: number
}

const MIN_WIDTH = 520
const MIN_HEIGHT = 600
const VISIBLE_WIDTH = 80
const VISIBLE_HEIGHT = 40

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * Read a saved window state; anything malformed is treated as a first launch.
 * @param text - Contents of `desktop/window-state.json`.
 * @returns The saved rectangle, or undefined when the file cannot be used.
 */
export function parseWindowState(text: string): SavedWindowState | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const { x, y, width, height, maximized } = record
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return undefined
  if (width < MIN_WIDTH || height < MIN_HEIGHT) return undefined
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), maximized: maximized === true }
}

/**
 * Serialize the state written on resize, move, maximize, and hide.
 * @param bounds - `BrowserWindow.getNormalBounds()`, so a maximized window keeps its restored size.
 * @param maximized - Whether the window is maximized.
 * @returns JSON text for `desktop/window-state.json`.
 */
export function formatWindowState(bounds: Pick<SavedWindowState, 'x' | 'y' | 'width' | 'height'>, maximized: boolean): string {
  const { x, y, width, height } = bounds
  return JSON.stringify({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), maximized })
}

/**
 * Clamp the saved size to the screen that held the window and keep the position, moved
 * the minimum distance needed to sit fully on that screen, when a usable corner
 * of the unclamped window still overlaps it.
 * @param state - State read from disk.
 * @param displays - Work areas of the screens currently attached.
 * @returns The size to apply; the saved position only when it is still usable.
 */
export function restoreWindowState(state: SavedWindowState, displays: readonly WindowWorkArea[]): RestoredWindowState {
  let anchor: WindowWorkArea | undefined
  let anchorOverlap = 0
  let largest: WindowWorkArea | undefined
  for (const area of displays) {
    const overlapX = Math.min(state.x + state.width, area.x + area.width) - Math.max(state.x, area.x)
    const overlapY = Math.min(state.y + state.height, area.y + area.height) - Math.max(state.y, area.y)
    if (overlapX >= VISIBLE_WIDTH && overlapY >= VISIBLE_HEIGHT) {
      const overlap = overlapX * overlapY
      if (anchor === undefined || overlap > anchorOverlap) {
        anchor = area
        anchorOverlap = overlap
      }
    }
    if (largest === undefined || area.width * area.height > largest.width * largest.height) largest = area
  }
  const screen = anchor ?? largest
  if (screen === undefined) return { width: state.width, height: state.height }
  const width = Math.min(state.width, screen.width)
  const height = Math.min(state.height, screen.height)
  if (anchor === undefined || width !== state.width || height !== state.height) return { width, height }
  const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high)
  return {
    x: clamp(state.x, anchor.x, anchor.x + anchor.width - width),
    y: clamp(state.y, anchor.y, anchor.y + anchor.height - height),
    width,
    height,
  }
}
