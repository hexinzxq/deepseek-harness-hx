import { expect, it } from 'vitest'
import { formatWindowState, parseWindowState, restoreWindowState, type SavedWindowState } from '../src/window-state.ts'

const SAVE: SavedWindowState = { x: 120, y: 80, width: 1280, height: 820, maximized: false }
const SCREEN = { x: 0, y: 0, width: 1512, height: 982 }

it('round-trips a saved rectangle and its maximized flag', () => {
  expect(parseWindowState(formatWindowState(SAVE, true))).toEqual({ ...SAVE, maximized: true })
  expect(parseWindowState(formatWindowState(SAVE, false))?.maximized).toBe(false)
})

it('treats a missing, malformed, or too-small state as a first launch', () => {
  expect(parseWindowState('not json')).toBeUndefined()
  expect(parseWindowState('[]')).toBeUndefined()
  expect(parseWindowState('{"x":0,"y":0,"width":400,"height":800}')).toBeUndefined()
  expect(parseWindowState('{"x":0,"y":0,"width":"1280","height":820}')).toBeUndefined()
  expect(parseWindowState('{"x":0,"y":0,"width":1280}')).toBeUndefined()
})

it('restores the position when it still overlaps an attached screen', () => {
  expect(restoreWindowState(SAVE, [SCREEN])).toEqual({ x: 120, y: 80, width: 1280, height: 820 })
  expect(restoreWindowState({ ...SAVE, x: -600, y: 100 }, [SCREEN])).toEqual({ x: 0, y: 100, width: 1280, height: 820 })
})

it('keeps the size and drops the position when the screen that held it is gone', () => {
  expect(restoreWindowState({ ...SAVE, x: 4000 }, [SCREEN])).toEqual({ width: 1280, height: 820 })
  expect(restoreWindowState({ ...SAVE, y: -900 }, [SCREEN])).toEqual({ width: 1280, height: 820 })
})

it('shrinks a window that is larger than the screen it belonged to', () => {
  const big = { ...SAVE, width: 3000, height: 2000 }
  expect(restoreWindowState(big, [SCREEN])).toEqual({ width: 1512, height: 982 })
})

it('clamps to the screen the window overlaps, not the largest one', () => {
  const second = { x: 1512, y: 0, width: 1024, height: 768 }
  const onSecond = { ...SAVE, x: 1512 + 100, width: 2000, height: 900 }
  expect(restoreWindowState(onSecond, [SCREEN, second])).toEqual({ width: 1024, height: 768 })
})

it('slides a window that hangs off the right or bottom edge back onto the screen', () => {
  expect(restoreWindowState({ ...SAVE, x: 800 }, [SCREEN])).toEqual({ x: 232, y: 80, width: 1280, height: 820 })
  expect(restoreWindowState({ ...SAVE, y: 500 }, [SCREEN])).toEqual({ x: 120, y: 162, width: 1280, height: 820 })
})
