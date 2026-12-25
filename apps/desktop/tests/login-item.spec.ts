import { expect, it, vi } from 'vitest'
import { readLoginItem, startsHiddenAtLogin, writeLoginItem, type LoginItemHost } from '../src/login-item.ts'

function host(initial: boolean, recorded?: boolean) {
  let state = initial
  const get = vi.fn(() => ({ openAtLogin: state }))
  const set = vi.fn((settings: { openAtLogin: boolean }) => {
    if (recorded !== undefined) state = recorded
    else state = settings.openAtLogin
  })
  return { get, set, host: { getLoginItemSettings: get, setLoginItemSettings: set } as LoginItemHost }
}

it('reads the operating system answer', () => {
  expect(readLoginItem(host(true).host)).toBe(true)
  expect(readLoginItem(host(false).host)).toBe(false)
})

it('writes the requested state and confirms it', () => {
  const h = host(false)
  writeLoginItem(h.host, true)
  expect(h.set).toHaveBeenCalledWith({ openAtLogin: true })
  expect(readLoginItem(h.host)).toBe(true)
})

it('throws when the write leaves the login item in the previous state', () => {
  const h = host(false, false)
  expect(() => { writeLoginItem(h.host, true) }).toThrow('the login item stayed disabled after asking for enabled')
})

it('starts hidden only for a macOS login launch', () => {
  expect(startsHiddenAtLogin('darwin', true)).toBe(true)
  expect(startsHiddenAtLogin('darwin', false)).toBe(false)
  expect(startsHiddenAtLogin('win32', true)).toBe(false)
  expect(startsHiddenAtLogin('linux', true)).toBe(false)
})
