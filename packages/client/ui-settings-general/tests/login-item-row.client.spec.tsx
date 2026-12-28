// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { LoginItemRow } from '../src/client/LoginItemRow.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

type T = ComponentProps<typeof LoginItemRow>['t']
const t: T = key => (en as Record<string, string>)[key] ?? key

describe('LoginItemRow', () => {
  it('reads the current state and toggles it', async () => {
    const set = vi.fn(async () => {})
    render(<LoginItemRow t={t} get={async () => false} set={set} />)
    const toggle = await screen.findByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    act(() => { toggle.click() })
    await waitFor(() => { expect(toggle.getAttribute('aria-checked')).toBe('true') })
    expect(set).toHaveBeenCalledWith(true)
  })

  it('keeps the switch and reports a failed write', async () => {
    const set = vi.fn(async () => { throw new Error('login item refused') })
    render(<LoginItemRow t={t} get={async () => false} set={set} />)
    const toggle = await screen.findByRole('switch')
    act(() => { toggle.click() })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(en['desktop.loginItem.failed'])
    expect(toggle.getAttribute('aria-checked')).toBe('false')
  })

  it('re-reads the state when the window regains focus', async () => {
    let value = true
    render(<LoginItemRow t={t} get={async () => value} set={vi.fn()} />)
    const toggle = await screen.findByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    value = false
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => { expect(toggle.getAttribute('aria-checked')).toBe('false') })
  })

  it('shows the switch off when the state cannot be read', async () => {
    render(<LoginItemRow t={t} get={async () => { throw new Error('no settings') }} set={vi.fn()} />)
    const toggle = await screen.findByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
  })
})
