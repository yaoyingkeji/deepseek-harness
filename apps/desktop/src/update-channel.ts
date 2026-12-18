/** Desktop update channel identifier shared across local settings, coordinator, and IPC. */
import type { DesktopUpdatePreferences } from './settings-file.ts'

/** Update channel identifier (`stable`, `develop`, `nightly`, or this fork's `branch` feed). */
export type DesktopUpdateChannel = DesktopUpdatePreferences['channel'] | 'branch'
