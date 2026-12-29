import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'

const shortcuts = vi.hoisted(() => ({ register: vi.fn(() => true), unregister: vi.fn() }))
vi.mock('electron', () => ({ globalShortcut: shortcuts }))

const { DEFAULT_GLOBAL_SHORTCUT, installGlobalShortcut, resolveGlobalShortcut } =
  await import('../src/global-shortcut.ts')
const { DesktopSettingsFile, readGlobalShortcutPreference } = await import('../src/settings-file.ts')

beforeEach(() => {
  vi.clearAllMocks()
  shortcuts.register.mockReturnValue(true)
})

it('defaults to the documented combination and turns off on an empty override', () => {
  expect(resolveGlobalShortcut({})).toBe(DEFAULT_GLOBAL_SHORTCUT)
  expect(resolveGlobalShortcut({ DSH_DESKTOP_GLOBAL_SHORTCUT: '  ' })).toBeUndefined()
  expect(resolveGlobalShortcut({ DSH_DESKTOP_GLOBAL_SHORTCUT: ' Control+Shift+D ' })).toBe('Control+Shift+D')
})

it('registers the summon key, says so, and releases it with the returned disposer', () => {
  const focus = vi.fn()
  const report = vi.fn()
  const { outcome, release } = installGlobalShortcut('Alt+Command+Space', focus, report)
  expect(outcome).toBe('registered')
  expect(shortcuts.register).toHaveBeenCalledWith('Alt+Command+Space', focus)
  expect(report).toHaveBeenCalledWith('global shortcut Alt+Command+Space registered')
  release()
  expect(shortcuts.unregister).toHaveBeenCalledWith('Alt+Command+Space')
})

it('says so when another application already owns the combination', () => {
  shortcuts.register.mockReturnValueOnce(false)
  const report = vi.fn()
  const { outcome, release } = installGlobalShortcut('Alt+Command+Space', vi.fn(), report)
  expect(outcome).toBe('taken')
  expect(report).toHaveBeenCalledWith(expect.stringContaining('already taken'))
  release()
  expect(shortcuts.unregister).not.toHaveBeenCalled()
})

it('does nothing when the feature is off', () => {
  const { outcome, release } = installGlobalShortcut(undefined, vi.fn())
  expect(outcome).toBe('off')
  expect(shortcuts.register).not.toHaveBeenCalled()
  release()
})

it('keeps a turned-off summon key off when the app starts again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-summon-off-'))
  try {
    expect(resolveGlobalShortcut({}, 'darwin', undefined)).toBe(DEFAULT_GLOBAL_SHORTCUT)
    await new DesktopSettingsFile(root).saveGlobalShortcut('')
    const preference = await readGlobalShortcutPreference(root)
    expect(preference).toEqual({ kind: 'value', value: '' })
    expect(resolveGlobalShortcut({}, 'darwin', preference.kind === 'value' ? preference.value : undefined)).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
