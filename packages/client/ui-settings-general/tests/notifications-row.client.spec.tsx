// @vitest-environment jsdom
/**
 * Desktop notification category switches: per-category toggles, the all-on /
 * all-off quick control, and best-effort persistence without clobbering.
 */
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { TriggerContentProps } from '../src/client/chrome.tsx'
import { en } from '../src/client/locales.ts'
import { DesktopNotificationsRow, type DesktopNotificationsRowInjected } from '../src/client/DesktopNotificationsRow.tsx'
import type { DesktopNotificationSettings, DesktopNotificationsBridge } from '../src/types.ts'

const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined, reload: () => {} })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null })

const t: TriggerContentProps['t'] = key => (en as Record<string, string>)[key] ?? key

const unusedHook = (() => { throw new Error('unused by notifications row') }) as never
type AttentionSnapshot = Parameters<Parameters<TriggerContentProps['useSessionStatus']>[0]>[0]
const noAttention: AttentionSnapshot = new Map()
const useSessionStatus: TriggerContentProps['useSessionStatus'] = selector => selector(noAttention)
const kit = {
  useSessions: unusedHook, useSessionStatus,
  usePanelInfo, useSessionRetainInfo: () => undefined, useResource, useWorkspaces: unusedHook,
  useContextMenu: contextMenuHook(),
  ...allowAllAccess,
  ...responsiveHooks(), ...themeHooks(),
}

/** Bridge over an in-memory settings snapshot with call spies. */
function notificationsBridge(initial: DesktopNotificationSettings) {
  let current = { ...initial }
  const set = vi.fn(async (category: string, enabled: boolean) => {
    if (category.startsWith('sticky:')) {
      const cat = category.slice(7) as keyof DesktopNotificationSettings['sticky']
      current = { ...current, sticky: { ...current.sticky, [cat]: enabled } }
    } else {
      current = { ...current, [category]: enabled }
    }
  })
  const reset = vi.fn(async (): Promise<DesktopNotificationSettings> => {
    current = { ...initial }
    return { ...current }
  })
  const get = vi.fn(async (): Promise<DesktopNotificationSettings> => ({ ...current }))
  const bridge: DesktopNotificationsBridge = { get, set, reset }
  return { bridge, read: () => current }
}

const DEFAULTS: DesktopNotificationSettings = {
  approval: true, question: true, job: true, subagent: false, credential: false, remote: false, session: false,
  plugin: false, schedule: false, goal: false, nonCurrentSession: false, trayFlash: false,
  focused: false,
  sticky: {
    approval: false, question: false, job: false, subagent: false, credential: false,
    remote: false, session: false, plugin: false, schedule: false, goal: false,
  },
}

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

describe('DesktopNotificationsRow', () => {
  it('renders one switch per category plus the focus-mode switch, with the flood warning on recommended-off rows', async () => {
    const { bridge } = notificationsBridge(DEFAULTS)
    const injected: DesktopNotificationsRowInjected = { bridge }
    const view = render(<DesktopNotificationsRow {...kit} t={t} {...injected} />)
    const switches = screen.getAllByRole('switch')
    // 10 categories × 2 (enable + sticky) + focused + nonCurrentSession + trayFlash = 23
    expect(switches).toHaveLength(23)
    // Approval/question/job default on; subagent/credential/remote/session default off.
    expect(screen.getByRole('switch', { name: 'Approval requests' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('switch', { name: 'Subagent finished' }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('switch', { name: 'Credentials needed' }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('switch', { name: 'Remote access request' }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('switch', { name: 'New session' }).getAttribute('aria-checked')).toBe('false')
    // The focus-mode switch defaults to off (notifications only while unfocused).
    expect(screen.getByRole('switch', { name: 'Show notifications while focused' }).getAttribute('aria-checked')).toBe('false')
    // Recommended-off rows carry the flood warning.
    expect(screen.getAllByText('Not recommended — may cause notification flooding')).toHaveLength(6)
    // The quick control starts as all-on (mixed state).
    expect(screen.getByRole('button', { name: 'Enable all' })).toBeTruthy()
    await waitFor(() => { expect(bridge.get).toHaveBeenCalled() })
    view.unmount()
  })

  it('turns every category on with one click and off again with a second click, leaving the focus switch independent', async () => {
    const { bridge, read } = notificationsBridge(DEFAULTS)
    const injected: DesktopNotificationsRowInjected = { bridge }
    render(<DesktopNotificationsRow {...kit} t={t} {...injected} />)
    // First click: enable all (category switches only; the focus, non-current
    // and tray-flash switches are modes, not categories).
    fireEvent.click(screen.getByRole('button', { name: 'Enable all' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Disable all' })).toBeTruthy() })
    const modeLabels = new Set(['Show notifications while focused', 'Non-current session', 'Tray icon flash', 'Manual close'])
    const categorySwitches = screen.getAllByRole('switch').filter(sw => !modeLabels.has(sw.getAttribute('aria-label') ?? ''))
    // Only the 10 enable switches; the 10 sticky switches are filtered because
    // their aria-label is "Manual close" and they are also excluded.
    expect(categorySwitches).toHaveLength(10)
    expect(categorySwitches.every(sw => sw.getAttribute('aria-checked') === 'true')).toBe(true)
    // 10 category sets + 10 sticky sets = 20 calls
    expect(bridge.set).toHaveBeenCalledTimes(20)
    expect(read().focused).toBe(false)
    // Second click: disable all.
    fireEvent.click(screen.getByRole('button', { name: 'Disable all' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Enable all' })).toBeTruthy() })
    expect(categorySwitches.every(sw => sw.getAttribute('aria-checked') === 'false')).toBe(true)
    // 20 + 20 = 40 total
    expect(bridge.set).toHaveBeenCalledTimes(40)
    expect(read().focused).toBe(false)
  })

  it('toggles the focus-mode switch independently of the category switches', async () => {
    const { bridge, read } = notificationsBridge(DEFAULTS)
    const injected: DesktopNotificationsRowInjected = { bridge }
    render(<DesktopNotificationsRow {...kit} t={t} {...injected} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Show notifications while focused' }))
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Show notifications while focused' }).getAttribute('aria-checked')).toBe('true')
    })
    expect(bridge.set).toHaveBeenLastCalledWith('focused', true)
    expect(read().focused).toBe(true)
    // Categories stay untouched.
    expect(read().approval).toBe(true)
    expect(read().subagent).toBe(false)
  })

  it('persists an individual switch and keeps later toggles independent', async () => {
    const { bridge, read } = notificationsBridge(DEFAULTS)
    const injected: DesktopNotificationsRowInjected = { bridge }
    render(<DesktopNotificationsRow {...kit} t={t} {...injected} />)
    // Toggle the credential switch on.
    fireEvent.click(screen.getByRole('switch', { name: 'Credentials needed' }))
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Credentials needed' }).getAttribute('aria-checked')).toBe('true')
    })
    expect(bridge.set).toHaveBeenLastCalledWith('credential', true)
    // Toggle the subagent switch on: the previous toggle must survive.
    fireEvent.click(screen.getByRole('switch', { name: 'Subagent finished' }))
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Subagent finished' }).getAttribute('aria-checked')).toBe('true')
    })
    expect(read().credential).toBe(true)
    expect(read().subagent).toBe(true)
    // Two recommended-off rows remain on while the rest stay default: the
    // quick control reports the mixed state as "enable all", not "disable all".
    expect(screen.getByRole('button', { name: 'Enable all' })).toBeTruthy()
  })
})
