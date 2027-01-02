/** Desktop-only row: records and stores the system-wide summon keystroke. */
import { useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopGlobalShortcutChange } from '../types.ts'
import css from './SummonKeyRow.module.css'

/** Framework-bound shell access; registration itself stays in Electron. */
export interface SummonKeyRowInjected {
  get(): Promise<{ readonly accelerator: string | null; readonly available: boolean }>
  set(accelerator: string | null): Promise<DesktopGlobalShortcutChange>
  subscribe(listener: (accelerator: string | null) => void): () => void
  recording(active: boolean): Promise<void>
}

/** Outcome wording shown below the row when a change did not take effect. */
type SummonKeyFailure = Extract<DesktopGlobalShortcutChange, { kind: 'failed' }>['reason']

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'CapsLock'])

/**
 * Translate a keydown into an Electron accelerator. Modifiers only count together with a key.
 * @param event - The key press being recorded.
 * @returns An accelerator, or undefined when the press alone cannot form one.
 */
function acceleratorFrom(event: KeyboardEvent): string | undefined {
  const key = keyName(event)
  if (key === undefined) return undefined
  const modifiers: string[] = []
  if (event.ctrlKey) modifiers.push('Control')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')
  if (event.metaKey) modifiers.push(/Mac/i.test(navigator.userAgent) ? 'Command' : 'Super')
  if (modifiers.length === 0 && !/^F\d{1,2}$/.test(key)) return undefined
  return [...modifiers, key].join('+')
}

function keyName(event: KeyboardEvent): string | undefined {
  if (event.key === ' ') return 'Space'
  if (/^[a-zA-Z0-9]$/.test(event.key)) return event.key.toUpperCase()
  if (/^F\d{1,2}$/.test(event.key)) return event.key
  if (event.key === 'ArrowUp') return 'Up'
  if (event.key === 'ArrowDown') return 'Down'
  if (event.key === 'ArrowLeft') return 'Left'
  if (event.key === 'ArrowRight') return 'Right'
  if (['Tab', 'Enter', 'Backspace', 'Delete', 'Escape', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return event.key
  if (event.code.startsWith('Key')) return event.code.slice(3)
  if (event.code.startsWith('Digit')) return event.code.slice(5)
  return PUNCTUATION_KEYS[event.code]
}

/** Accelerator key names for the punctuation row, which keyName used to drop. */
const PUNCTUATION_KEYS: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
}

/**
 * Render the summon-keystroke row: current combination, a record button and an off switch.
 * @param props - Shell bridge, localized copy.
 * @returns The General settings row, absent outside Desktop.
 */
export function SummonKeyRow({ get, set, subscribe, recording: reportRecording, t }: PropsLocale<'settings'> & InjectFace<SummonKeyRowInjected>) {
  const [accelerator, setAccelerator] = useState<string | null | undefined>(undefined)
  const [unavailable, setUnavailable] = useState(false)
  const [recording, setRecording] = useState(false)
  const [nativeReady, setNativeReady] = useState(false)
  const [failure, setFailure] = useState<SummonKeyFailure | null>(null)
  const rowRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    void get().then((value) => {
      if (!live) return
      setAccelerator(value.accelerator)
      setUnavailable(!value.available)
    }, () => { if (live) setAccelerator(null) })
    const off = subscribe((value) => { setUnavailable(false); setAccelerator(value) })
    return () => { live = false; off() }
  }, [get, subscribe])

  useEffect(() => {
    if (!recording) return
    let disposed = false
    // Without this a press like Command+Q quits the app before the page can record it.
    // Listen only once the shell has switched that off: a key pressed during the round
    // trip would otherwise be handled by the menu while the row still shows it is recording.
    void reportRecording(true).then(() => { if (!disposed) setNativeReady(true) }, () => { if (!disposed) setRecording(false) })
    return () => {
      disposed = true
      setNativeReady(false)
      void reportRecording(false)
    }
  }, [recording, reportRecording])

  useEffect(() => {
    if (!recording || !nativeReady) return
    const onOutside = (event: MouseEvent): void => {
      if (rowRef.current !== null && event.target instanceof Node && rowRef.current.contains(event.target)) return
      setRecording(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRecording(false); return }
      if (MODIFIER_KEYS.has(event.key)) return
      const next = acceleratorFrom(event)
      if (next === undefined) return
      event.preventDefault()
      event.stopPropagation()
      setRecording(false)
      setFailure(null)
      void set(next).then((change) => {
        if (change.kind === 'failed') setFailure(change.reason)
      }, () => { setFailure('write') })
    }
    // Another application has focus now; the next key here is not meant for this row.
    const onBlur = (): void => { setRecording(false) }
    window.addEventListener('mousedown', onOutside, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('mousedown', onOutside, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [recording, nativeReady, set])

  if (accelerator === undefined) return null
  return <div ref={rowRef} className={css.row} role="group" aria-label={t('desktop.summon.title')}>
    <div className={css.rowText}>
      <div className={css.title}>{t('desktop.summon.title')}</div>
      <div className={css.description}>{t('desktop.summon.description')}</div>
      {failure !== null && <div className={css.error} role="alert">{t(FAILURE_COPY[failure])}</div>}
      {failure === null && unavailable && <div className={css.error} role="alert">{t('desktop.summon.unavailable')}</div>}
    </div>
    <div className={css.controls}>
      {accelerator !== null && <button type="button" className={css.clear}
        onClick={() => { setRecording(false); setFailure(null); void set(null).then((change) => { if (change.kind === 'failed') setFailure(change.reason) }) }}>
        {t('desktop.summon.clear')}
      </button>}
      <button type="button" className={`${css.selector} ${recording ? css.recording : ''}`}
        aria-label={t('desktop.summon.title')}
        onClick={() => { setFailure(null); setRecording(!recording) }}>
        {recording ? t('desktop.summon.recording') : accelerator ?? t('desktop.summon.unset')}
      </button>
    </div>
  </div>
}

const FAILURE_COPY: Record<SummonKeyFailure, 'desktop.summon.failed.taken' | 'desktop.summon.failed.invalid' | 'desktop.summon.failed.write'> = {
  taken: 'desktop.summon.failed.taken',
  invalid: 'desktop.summon.failed.invalid',
  write: 'desktop.summon.failed.write',
}
