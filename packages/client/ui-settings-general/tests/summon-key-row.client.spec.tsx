// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SummonKeyRow } from '../src/client/SummonKeyRow.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

type T = ComponentProps<typeof SummonKeyRow>['t']
const t: T = key => (en as Record<string, string>)[key] ?? key
const subscribe = (): (() => void) => () => {}
const reportRecording = vi.fn(async () => {})

function shortcutButton(): HTMLElement {
  return screen.getByRole('button', { name: en['desktop.summon.title'] })
}

async function startRecording(): Promise<void> {
  await screen.findByRole('group')
  // The row listens only after the shell acknowledged the switch.
  await act(async () => { shortcutButton().click() })
  expect(shortcutButton().textContent).toBe(en['desktop.summon.recording'])
}

describe('SummonKeyRow', () => {
  it('records a combination and sends it to the shell', async () => {
    const set = vi.fn(async () => ({ kind: 'applied' as const, accelerator: 'Control+K' }))
    render(<SummonKeyRow t={t} recording={reportRecording}
      get={async () => ({ accelerator: null, available: true })}
      set={set}
      subscribe={subscribe} />)
    await startRecording()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }))
    })
    await waitFor(() => { expect(set).toHaveBeenCalledWith('Control+K') })
    expect(shortcutButton().textContent).toBe(en['desktop.summon.unset'])
  })

  it('records a punctuation key by its physical code', async () => {
    const set = vi.fn(async () => ({ kind: 'applied' as const, accelerator: 'Control+,' }))
    render(<SummonKeyRow t={t} recording={reportRecording}
      get={async () => ({ accelerator: null, available: true })}
      set={set}
      subscribe={subscribe} />)
    await startRecording()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true }))
    })
    expect(set).toHaveBeenCalledWith('Control+,')
  })

  it('cancels on Escape without letting the key reach the page', async () => {
    const set = vi.fn(async () => ({ kind: 'applied' as const, accelerator: null }))
    const page = vi.fn()
    document.body.addEventListener('keydown', page)
    try {
      render(<SummonKeyRow t={t} recording={reportRecording}
        get={async () => ({ accelerator: null, available: true })}
        set={set}
        subscribe={subscribe} />)
      await startRecording()
      act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
      expect(shortcutButton().textContent).toBe(en['desktop.summon.unset'])
      expect(page).not.toHaveBeenCalled()
      expect(set).not.toHaveBeenCalled()
    } finally {
      document.body.removeEventListener('keydown', page)
    }
  })

  it('stops recording when the window loses focus', async () => {
    const set = vi.fn(async () => ({ kind: 'applied' as const, accelerator: 'Control+K' }))
    render(<SummonKeyRow t={t} recording={reportRecording}
      get={async () => ({ accelerator: null, available: true })}
      set={set}
      subscribe={subscribe} />)
    await startRecording()
    act(() => { window.dispatchEvent(new Event('blur')) })
    expect(shortcutButton().textContent).toBe(en['desktop.summon.unset'])
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }))
    })
    expect(set).not.toHaveBeenCalled()
  })

  it('stops recording when the user clicks elsewhere', async () => {
    const set = vi.fn(async () => ({ kind: 'applied' as const, accelerator: 'Control+K' }))
    render(<><SummonKeyRow t={t} recording={reportRecording}
      get={async () => ({ accelerator: null, available: true })}
      set={set}
      subscribe={subscribe} /><button type="button">other</button></>)
    await startRecording()
    fireEvent.mouseDown(screen.getByRole('button', { name: 'other' }))
    expect(shortcutButton().textContent).toBe(en['desktop.summon.unset'])
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true }))
    })
    expect(set).not.toHaveBeenCalled()
  })
})

describe('SummonKeyRow clear while recording', () => {
  it('turns the shortcut off and stops recording', async () => {
    let listener: (accelerator: string | null) => void = () => {}
    const set = vi.fn(async (accelerator: string | null) => {
      listener(accelerator)
      return { kind: 'applied' as const, accelerator }
    })
    render(<SummonKeyRow t={t} recording={reportRecording}
      get={async () => ({ accelerator: 'Control+K', available: true })}
      set={set}
      subscribe={(fn) => { listener = fn; return () => {} }} />)
    await screen.findByRole('group')
    act(() => { shortcutButton().click() })
    expect(shortcutButton().textContent).toBe(en['desktop.summon.recording'])
    act(() => { screen.getByRole('button', { name: en['desktop.summon.clear'] }).click() })
    await waitFor(() => { expect(set).toHaveBeenCalledWith(null) })
    expect(shortcutButton().textContent).toBe(en['desktop.summon.unset'])
  })
})

describe('SummonKeyRow startup state', () => {
  it('warns when the stored combination was taken at startup and clears it after a change', async () => {
    let listener: (value: string | null) => void = () => {}
    render(<SummonKeyRow t={t} recording={reportRecording}
      get={async () => ({ accelerator: 'Alt+Command+Space', available: false })}
      set={async () => ({ kind: 'applied' as const, accelerator: null })}
      subscribe={(fn) => { listener = fn; return () => {} }} />)
    await screen.findByRole('group')
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['desktop.summon.unavailable']) })
    expect(shortcutButton().textContent).toBe('Alt+Command+Space')
    act(() => { listener(null) })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('SummonKeyRow native menu shortcuts', () => {
  it('suspends the window menu accelerators only while recording', async () => {
    const report = vi.fn(async () => {})
    render(<SummonKeyRow t={t} recording={report}
      get={async () => ({ accelerator: null, available: true })}
      set={async () => ({ kind: 'applied', accelerator: null })}
      subscribe={subscribe} />)
    await screen.findByRole('group')
    expect(report).not.toHaveBeenCalled()
    await act(async () => { shortcutButton().click() })
    await waitFor(() => { expect(report).toHaveBeenCalledWith(true) })
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    await waitFor(() => { expect(report).toHaveBeenLastCalledWith(false) })
  })

  it('does not take a key until the shell has switched the menu off', async () => {
    const set = vi.fn(async () => ({ kind: 'applied' as const, accelerator: 'Control+K' }))
    let release: () => void = () => {}
    const report = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    render(<SummonKeyRow t={t} recording={report}
      get={async () => ({ accelerator: null, available: true })}
      set={set}
      subscribe={subscribe} />)
    await screen.findByRole('group')
    act(() => { shortcutButton().click() })
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true })) })
    expect(set).not.toHaveBeenCalled()
    expect(shortcutButton().textContent).toBe(en['desktop.summon.recording'])
    await act(async () => { release() })
    await waitFor(() => { expect(report).toHaveBeenCalledWith(true) })
  })

  it('stops recording when the shell cannot switch the menu off', async () => {
    const report = vi.fn(async () => { throw new Error('gone') })
    render(<SummonKeyRow t={t} recording={report}
      get={async () => ({ accelerator: null, available: true })}
      set={async () => ({ kind: 'applied', accelerator: null })}
      subscribe={subscribe} />)
    await screen.findByRole('group')
    act(() => { shortcutButton().click() })
    await waitFor(() => { expect(shortcutButton().textContent).toBe(en['desktop.summon.unset']) })
  })
})
