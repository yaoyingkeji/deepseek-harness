/**
 * Local Electron shell settings, loaded once per process independently of the Host.
 * Ownership: .agents/notes/implemented/architecture/2026-10-08-desktop-shell-configuration.md.
 */
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { DESKTOP_SETTINGS_VERSION, DesktopSettingsFile, type DesktopUpdatePreferences } from './settings-file.ts'

/** Resolved shell preferences; absent or invalid fields use the defaults without rewriting existing files. */
export interface DesktopSettings {
  readonly linuxTrayEnabled: boolean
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
    linuxTrayEnabled: true,
    updates: { allowTestAuthPopupWindow: false },
    window: { closeBehavior: 'hide' },
    notifications: { ...DESKTOP_NOTIFICATION_DEFAULTS, sticky: { ...DESKTOP_NOTIFICATION_DEFAULTS.sticky } },
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const CATEGORIES = ['approval', 'question', 'job', 'subagent', 'credential', 'remote', 'session', 'plugin', 'schedule', 'goal'] as const

/** Report one unusable field without discarding the rest of the document. */
function logInvalidField(path: string, name: string): void {
  try {
    console.warn(`desktop settings: ${path}: ${name} is invalid; using its default`)
  } catch (_logError) {
    // An unavailable diagnostic stream must not block startup or discard other preferences.
  }
}

function booleanChoice(value: unknown, fallback: boolean, name: string, path: string): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') { logInvalidField(path, name); return fallback }
  return value
}

/** Resolve branch window/notification preferences from the document's unknown root fields. */
function resolveBranchPreferences(document: Record<string, unknown>, path: string): Pick<DesktopSettings, 'window' | 'notifications'> {
  let closeBehavior: DesktopCloseBehavior = 'hide'
  const window = document.window
  if (window !== undefined) {
    const value = record(window) ? window.closeBehavior : undefined
    if (value === 'hide' || value === 'quit') closeBehavior = value
    else if (value !== undefined) logInvalidField(path, 'window.closeBehavior')
  }
  const notifications = defaultSettings().notifications
  const source = document.notifications
  if (source !== undefined && record(source)) {
    for (const category of CATEGORIES) {
      notifications[category] = booleanChoice(source[category], notifications[category], `notifications.${category}`, path)
    }
    for (const key of ['focused', 'nonCurrentSession', 'trayFlash'] as const) {
      notifications[key] = booleanChoice(source[key], notifications[key], `notifications.${key}`, path)
    }
    const sticky = source.sticky
    if (sticky !== undefined && record(sticky)) {
      for (const category of CATEGORIES) {
        notifications.sticky[category] = booleanChoice(sticky[category], notifications.sticky[category], `notifications.sticky.${category}`, path)
      }
    } else if (sticky !== undefined) logInvalidField(path, 'notifications.sticky')
  } else if (source !== undefined) logInvalidField(path, 'notifications')
  return { window: { closeBehavior }, notifications }
}

/**
 * Initialize the shared document explicitly at startup, then resolve shell preferences independently.
 * @param userData - Electron userData, independent of DSH_HOME.
 * @param defaultChannel - Package default for installations without a saved channel.
 * @returns Resolved shell settings. Invalid fields use their defaults; the file is never repaired from here.
 */
export async function readDesktopSettings(
  userData: string,
  defaultChannel: DesktopUpdatePreferences['channel'] = 'stable',
): Promise<DesktopSettings> {
  const file = new DesktopSettingsFile(userData)
  const defaults = defaultSettings()
  const initialized = await file.initialize(defaultChannel)
  const writeError = initialized.kind === 'error' && initialized.error.problem.kind === 'write' ? initialized.error : undefined
  const result = writeError ? await file.read() : initialized
  if (writeError) {
    try {
      console.warn(`desktop settings: initialization failed for ${file.path}, will recheck on next startup`, writeError)
    } catch (_error) {
      // Logging must not block updates.
    }
  }
  if (result.kind !== 'ready') {
    try {
      console.warn(`desktop settings: ${file.path}: using defaults because settings could not be loaded`,
        result.kind === 'error' ? result.error : new Error('settings file is missing'))
    } catch (_logError) {
      // Diagnostic output is best effort; optional settings must not block startup.
    }
    return defaults
  }
  const tray = result.fields.linuxTrayEnabled
  if (tray.kind === 'invalid') logInvalidField(file.path, 'linuxTrayEnabled')
  const preference = result.fields.allowTestAuthPopupWindow
  if (preference.kind === 'invalid') {
    try {
      console.warn(`desktop settings: ${file.path}: using defaults because settings could not be loaded`, preference.error)
    } catch (_logError) {
      // Optional popup settings remain disabled even when diagnostic output is unavailable.
    }
    return defaults
  }
  const document = result.document as Record<string, unknown>
  return {
    linuxTrayEnabled: tray.kind === 'valid' ? tray.value : defaults.linuxTrayEnabled,
    updates: { allowTestAuthPopupWindow: preference.kind === 'valid' ? preference.value : defaults.updates.allowTestAuthPopupWindow },
    ...resolveBranchPreferences(document, file.path),
  }
}

/**
 * Persist branch window/notification preferences through the shared file lock,
 * preserving version, channel, unlock state and unknown fields.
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
