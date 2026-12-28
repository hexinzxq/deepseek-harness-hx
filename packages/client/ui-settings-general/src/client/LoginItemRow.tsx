/** Desktop-only row: opens the application at login. */
import { useEffect, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './LoginItemRow.module.css'

/** Framework-bound shell access; the operating-system login item stays in Electron. */
export interface LoginItemRowInjected {
  get(): Promise<boolean>
  set(enabled: boolean): Promise<void>
}

/**
 * Render the open-at-login toggle.
 * @param props - Shell bridge and localized copy.
 * @returns The General settings row, absent outside Desktop.
 */
export function LoginItemRow({ get, set, t }: PropsLocale<'settings'> & InjectFace<LoginItemRowInjected>) {
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    const read = (): void => {
      void get().then((value) => { if (live) setEnabled(value) }, () => { if (live) setEnabled(false) })
    }
    // The user can also flip this switch in System Settings; returning to the app shows the truth.
    const onFocus = (): void => { read() }
    read()
    window.addEventListener('focus', onFocus)
    return () => { live = false; window.removeEventListener('focus', onFocus) }
  }, [get])

  if (enabled === undefined) return null
  return <div className={css.row} role="group" aria-label={t('desktop.loginItem.title')}>
    <div className={css.rowText}>
      <div className={css.title}>{t('desktop.loginItem.title')}</div>
      <div className={css.description}>{t('desktop.loginItem.description')}</div>
      {failed && <div className={css.error} role="alert">{t('desktop.loginItem.failed')}</div>}
    </div>
    <Switch checked={enabled} disabled={busy} label={t('desktop.loginItem.title')}
      onChange={(next) => {
        setFailed(false)
        setBusy(true)
        void set(next).then(() => { setEnabled(next) }, () => { setFailed(true) }).finally(() => { setBusy(false) })
      }} />
  </div>
}
