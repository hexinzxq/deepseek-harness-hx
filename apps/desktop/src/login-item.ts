/** The operating system's login item for the desktop app, when the platform keeps one. */

/** The part of Electron's app that reads and writes the login item. */
export interface LoginItemHost {
  /** @returns Electron's login item settings for this app. */
  getLoginItemSettings(): { openAtLogin: boolean }
  /**
   * @param settings - the login item state to ask the operating system for.
   */
  setLoginItemSettings(settings: { openAtLogin: boolean }): void
}

/**
 * Read whether the operating system will open the app at login.
 * @param host - Electron's app, or a test double.
 * @returns the operating system's current answer; a platform without a login item reports false.
 */
export function readLoginItem(host: LoginItemHost): boolean {
  return host.getLoginItemSettings().openAtLogin
}

/**
 * Ask for the login item state and confirm the operating system recorded it.
 * Electron reports some macOS refusals, such as an unsigned development bundle, by returning
 * without an error; a state that did not change is therefore reported as a failed write.
 * @param host - Electron's app, or a test double.
 * @param enabled - whether the app should open at login.
 * @throws when the operating system's login item is still in the previous state after the write.
 */
export function writeLoginItem(host: LoginItemHost, enabled: boolean): void {
  host.setLoginItemSettings({ openAtLogin: enabled })
  const applied = host.getLoginItemSettings().openAtLogin
  if (applied !== enabled) {
    throw new Error(`the login item stayed ${applied ? 'enabled' : 'disabled'} after asking for ${enabled ? 'enabled' : 'disabled'}`)
  }
}

/**
 * Whether a launch that the operating system started at login should stay in the background.
 * Only macOS reports that launch; a launch by the user always shows the window.
 * @param platform - the running platform.
 * @param openedAtLogin - whether the operating system started the app at login.
 * @returns true when the window should stay hidden until the user summons it.
 */
export function startsHiddenAtLogin(platform: NodeJS.Platform, openedAtLogin: boolean): boolean {
  return platform === 'darwin' && openedAtLogin
}
