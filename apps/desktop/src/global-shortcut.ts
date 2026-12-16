/** One system-wide keystroke that brings the product window forward. */
import { globalShortcut } from 'electron'

/** Free on a stock macOS keyboard, and unused by the application's own bindings. */
export const DEFAULT_GLOBAL_SHORTCUT = 'Alt+Command+Space'

/** `Alt+Command` does not parse outside macOS, so other platforms get their own pair. */
export const DEFAULT_GLOBAL_SHORTCUT_OTHER = 'Control+Alt+Space'

/**
 * Read the configured accelerator.
 * @param environment - process environment carrying the override; it wins over the stored preference.
 * @param platform - `process.platform` of the running desktop; picks the platform default.
 * @param preference - `globalShortcut` from `<userData>/desktop/settings.json`, when present.
 * @returns the accelerator to register, or undefined when the feature is off.
 */
export function resolveGlobalShortcut(
  environment: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, preference?: string,
): string | undefined {
  const configured = environment.DSH_DESKTOP_GLOBAL_SHORTCUT ?? preference
  if (configured === undefined) return platform === 'darwin' ? DEFAULT_GLOBAL_SHORTCUT : DEFAULT_GLOBAL_SHORTCUT_OTHER
  const trimmed = configured.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Register the summon keystroke for this run.
 * @param accelerator - Electron accelerator, or undefined to leave the system alone.
 * @param focus - reveals the product window; the callback runs on the main thread.
 * @param report - receives one line when the combination is taken by another application.
 * @returns the registration outcome and a release for it.
 */
export function installGlobalShortcut(
  accelerator: string | undefined, focus: () => void, report: (message: string) => void = console.error,
): { readonly outcome: 'off' | 'registered' | 'taken' | 'invalid'; readonly release: () => void } {
  if (accelerator === undefined) return { outcome: 'off', release: () => undefined }
  let owned: string | undefined
  try {
    if (!globalShortcut.register(accelerator, focus)) {
      report(`global shortcut ${accelerator} is already taken by another application; the window cannot be summoned with it`)
      return { outcome: 'taken', release: () => undefined }
    }
    owned = accelerator
    report(`global shortcut ${accelerator} registered`)
  } catch (error: unknown) {
    report(`global shortcut ${accelerator} is not a valid accelerator: ${error instanceof Error ? error.message : String(error)}`)
    return { outcome: 'invalid', release: () => undefined }
  }
  return {
    outcome: 'registered',
    release: () => {
      if (owned !== undefined) globalShortcut.unregister(owned)
      owned = undefined
    },
  }
}
