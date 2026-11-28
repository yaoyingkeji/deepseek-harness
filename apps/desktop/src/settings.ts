/**
 * Local Electron shell settings, loaded once per process independently of the Host.
 * Ownership: .agents/notes/implemented/architecture/2026-10-08-desktop-shell-configuration.md.
 */
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { DESKTOP_SETTINGS_VERSION, DesktopSettingsFile } from './settings-file.ts'

/** Resolved shell preferences; absent fields use the defaults without rewriting existing files. */
export interface DesktopSettings {
  readonly updates: {
    readonly allowTestAuthPopupWindow: boolean
  }
  readonly window: {
    /** Behavior of the window close button: hide to the tray or quit. */
    readonly closeBehavior: DesktopCloseBehavior
  }
  readonly notifications: DesktopNotificationSettings
}

/** Close-button behavior: keep the app in the background tray or exit completely. */
export type DesktopCloseBehavior = 'hide' | 'quit'

/** Notification categories that can be toggled from the General settings. */
export type DesktopNotificationCategory = 'approval' | 'question' | 'job' | 'subagent' | 'credential' | 'remote' | 'session' | 'plugin' | 'schedule' | 'goal'

/**
 * Resolved notification category switches plus the focus-mode and tray-flash
 * preferences. Category keys are all enabled by default except the
 * recommended-off set; `focused` decides whether notifications also appear
 * while the window has focus (false = only when the window is unfocused, the
 * non-disturbing default; true = always, convenient for verifying every
 * category); `nonCurrentSession` (true by default) sends notifications even
 * for non-current sessions; `trayFlash` (true by default) makes the tray icon
 * flash when a notification arrives.
 */
export type DesktopNotificationSettings = Record<DesktopNotificationCategory, boolean> & {
  focused: boolean
  nonCurrentSession: boolean
  trayFlash: boolean
  sticky: Record<DesktopNotificationCategory, boolean>
}

/**
 * Categories that can flood the user with notices and are therefore off by
 * default; the General settings marks them with a recommendation warning.
 */
export const DESKTOP_NOTIFICATION_RECOMMENDED_DISABLED: readonly DesktopNotificationCategory[] = ['subagent', 'credential', 'remote', 'session']

/** Every notification category with its default-enabled state. */
export const DESKTOP_NOTIFICATION_DEFAULTS: DesktopNotificationSettings = {
  approval: true,
  question: true,
  job: true,
  subagent: false,
  credential: false,
  remote: false,
  session: false,
  plugin: true,
  schedule: true,
  goal: true,
  focused: false,
  nonCurrentSession: true,
  trayFlash: true,
  sticky: {
    approval: false,
    question: false,
    job: false,
    subagent: false,
    credential: true,
    remote: true,
    session: false,
    plugin: false,
    schedule: false,
    goal: false,
  },
}

/** All branch-derived defaults that do not live in upstream's shared document. */
function defaultSettings(): DesktopSettings {
  return {
    updates: { allowTestAuthPopupWindow: false },
    window: { closeBehavior: 'hide' },
    notifications: { ...DESKTOP_NOTIFICATION_DEFAULTS, sticky: { ...DESKTOP_NOTIFICATION_DEFAULTS.sticky } },
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const CATEGORIES = ['approval', 'question', 'job', 'subagent', 'credential', 'remote', 'session', 'plugin', 'schedule', 'goal'] as const

/** Resolve branch window/notification preferences from the shared document. */
function resolveBranchPreferences(document: Record<string, unknown>, allow: boolean): DesktopSettings {
  const settings = defaultSettings()
  let closeBehavior: DesktopCloseBehavior = 'hide'
  const window = document.window
  if (window !== undefined) {
    if (!record(window)) throw new Error('window must be an object')
    const value = window.closeBehavior
    if (value !== undefined && value !== 'hide' && value !== 'quit') {
      throw new Error('window.closeBehavior must be "hide" or "quit"')
    }
    if (value === 'hide' || value === 'quit') closeBehavior = value
  }
  const notifications = document.notifications
  if (notifications !== undefined) {
    if (!record(notifications)) throw new Error('notifications must be an object')
    for (const category of CATEGORIES) {
      const enabled = notifications[category]
      if (enabled !== undefined && typeof enabled !== 'boolean') {
        throw new Error(`notifications.${category} must be true or false`)
      }
      if (typeof enabled === 'boolean') settings.notifications[category] = enabled
    }
    for (const key of ['focused', 'nonCurrentSession', 'trayFlash'] as const) {
      const value = notifications[key]
      if (value !== undefined && typeof value !== 'boolean') {
        throw new Error(`notifications.${key} must be true or false`)
      }
      if (typeof value === 'boolean') settings.notifications[key] = value
    }
    const sticky = notifications.sticky
    if (sticky !== undefined) {
      if (!record(sticky)) throw new Error('notifications.sticky must be an object')
      for (const category of CATEGORIES) {
        const value = sticky[category]
        if (value !== undefined && typeof value !== 'boolean') {
          throw new Error(`notifications.sticky.${category} must be true or false`)
        }
        if (typeof value === 'boolean') settings.notifications.sticky[category] = value
      }
    }
  }
  return {
    updates: { allowTestAuthPopupWindow: allow },
    window: { closeBehavior },
    notifications: settings.notifications,
  }
}

/**
 * Initialize the upstream-owned settings document, then resolve branch
 * window/notification preferences without replacing upstream channel fields.
 * @param userData - Electron userData, independent of DSH_HOME.
 * @returns Shared shell settings; invalid documents fall back to defaults.
 */
export async function readDesktopSettings(userData: string): Promise<DesktopSettings> {
  const file = new DesktopSettingsFile(userData)
  const defaults = defaultSettings()
  const result = await file.initialize()
  if (result.kind === 'error') {
    try {
      console.warn(`desktop settings: ${file.path}: using defaults because settings could not be loaded`, result.error)
    } catch (_logError) {
      // Diagnostic output is best effort; optional settings must not block startup.
    }
    return defaults
  }
  const document = result.kind === 'ready' ? result.document as Record<string, unknown> : {}
  const preference = result.kind === 'ready' ? result.fields.allowTestAuthPopupWindow : undefined
  const allow = preference?.kind === 'valid' ? preference.value : false
  try {
    return resolveBranchPreferences(document, allow)
  } catch (error) {
    try {
      console.warn(`desktop settings: ${file.path}: using defaults because settings could not be loaded`, error)
    } catch (_logError) {
      // Diagnostic output is best effort; optional settings must not block startup.
    }
    return defaults
  }
}

/**
 * Persist branch window/notification preferences through the upstream file
 * lock, preserving version, channel, unlock state and unknown fields.
 * @param userData - Electron userData, independent of DSH_HOME.
 * @param settings - Complete validated settings document to write.
 */
export async function writeDesktopSettings(userData: string, settings: DesktopSettings): Promise<void> {
  const file = new DesktopSettingsFile(userData)
  await mkdir(dirname(file.path), { recursive: true, mode: 0o700 })
  await withFileLock(file.path, async () => {
    const current = await file.read()
    const document = current.kind === 'ready' ? current.document as Record<string, unknown> : {}
    const updates = record(document.updates) ? document.updates : {}
    const next = {
      ...document,
      version: DESKTOP_SETTINGS_VERSION,
      updates: { ...updates, allowTestAuthPopupWindow: settings.updates.allowTestAuthPopupWindow },
      window: settings.window,
      notifications: settings.notifications,
    }
    await writeFileAtomic(file.path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  })
}
