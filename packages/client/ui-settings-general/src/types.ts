/** Type-only Electron update declarations shared by the settings UI and Desktop compatibility checks. */

/** Classified failure copy selected by the Web locale without exposing raw updater diagnostics. */
export type DesktopUpdateFailureKind =
  | 'configuration'
  | 'check'
  | 'check-network'
  | 'download'
  | 'download-network'
  | 'download-space'
  | 'download-permission'
  | 'download-busy'
  | 'install'
  | 'install-network'
  | 'stop-failed'
  | 'tasks-changed'
  | 'tasks-unavailable'
  | 'fullscreen-timeout'

/** Public semantic preload fields consumed by the settings row. */
export interface DesktopUpdatePresentation {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
  readonly configurationError?: DesktopChannelState['error']
}

/** Optional carrier API; it cannot select artifacts or authorize installation. */
export interface DesktopUpdateBridge {
  readonly channels?: DesktopChannelBridge
  status(): Promise<DesktopUpdatePresentation>
  open(): Promise<void>
  subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
}

/** Shared carrier status for the account row and collapsed sidebar badge. */
export interface DesktopUpdateView {
  readonly presentation?: DesktopUpdatePresentation
  readonly failed: boolean
  readonly opening: boolean
}

/** Shell-owned channel choices exposed through the isolated preload. */
export type DesktopUpdateChannel = 'nightly' | 'stable'

/** Current runtime selection and application status; failure never implies a successful switch. */
export interface DesktopChannelState {
  readonly channel: DesktopUpdateChannel | null
  readonly unlocked: boolean
  readonly changing: boolean
  readonly error?: 'read' | 'format' | 'channel' | 'cleanup'
}

/** Outcome of one UI action; failures are not global updater state. */
export type DesktopChannelChangeResult =
  | { readonly kind: 'applied' | 'unchanged'; readonly state: DesktopChannelState }
  | { readonly kind: 'failed'; readonly state: DesktopChannelState; readonly reason: 'save' | 'format' | 'permission' | 'apply' | 'uncertain' }

/** UI choices persist in the shell configuration, independently of Host settings. */
export interface DesktopChannelBridge {
  /** @returns Current shell selection and application status, without reading disk again. */
  get(): Promise<DesktopChannelState>
  /**
   * @param channel - Explicit user choice to persist and apply.
   * @returns The resulting selection or failure; it does not authorize installation.
   */
  set(channel: DesktopUpdateChannel): Promise<DesktopChannelChangeResult>
  /**
   * @param listener - Receives changes made from any Desktop window.
   * @returns Removes this window's subscription.
   */
  subscribe(listener: (state: DesktopChannelState) => void): () => void
}

/** Outcome of changing the shell summon keystroke from settings. */
export type DesktopGlobalShortcutChange =
  | { readonly kind: 'applied'; readonly accelerator: string | null }
  | { readonly kind: 'failed'; readonly reason: 'taken' | 'invalid' | 'write' }

/** Shell-owned startup registration; the operating-system login item stays in Electron. */
export interface DesktopLoginItemBridge {
  /** @returns whether Desktop opens automatically at login on this machine. */
  get(): Promise<boolean>
  /**
   * @param enabled - whether Desktop should open at login.
   * @returns resolves after the operating-system login item was updated.
   */
  set(enabled: boolean): Promise<void>
}

/** What the window knows about the summon key: the stored choice and whether it is live. */
export interface DesktopGlobalShortcutState {
  /** The accelerator the settings page shows, or null when the summon key is off. */
  readonly accelerator: string | null
  /** False when the stored accelerator is not the one registered in this process (taken at startup). */
  readonly available: boolean
}

/** Shell-owned system-wide summon keystroke; registration stays in Electron. */
export interface DesktopGlobalShortcutBridge {
  /** @returns the stored accelerator and whether this process actually registered it. */
  get(): Promise<DesktopGlobalShortcutState>
  /**
   * @param accelerator - Electron accelerator, or null/empty to turn the summon key off.
   * @returns Whether the registration took effect.
   */
  set(accelerator: string | null): Promise<DesktopGlobalShortcutChange>
  /**
   * @param listener - Receives the active accelerator, or null when off.
   * @returns Removes this window's subscription.
   */
  subscribe(listener: (accelerator: string | null) => void): () => void
  /**
   * Tell the shell whether the page is recording a combination, so the window's native menu
   * accelerators (for example Quit) stay out of the way while keys are captured.
   * @param active - Whether a combination is being recorded.
   */
  recording(active: boolean): Promise<void>
}
