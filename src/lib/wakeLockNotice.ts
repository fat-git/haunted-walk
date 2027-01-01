import type { WakeLockState } from '../hooks/useWakeLock'

/**
 * FAT-322: the wake-lock line in plain words. No API or error names: the
 * walker only needs to know whether the screen will stay on and what to do if
 * it will not. Nothing is shown while a request is still pending, so the
 * warning appears only once it is true.
 */
export const SCREEN_MAY_SLEEP_COPY =
  'Your screen may turn off during the walk. Tap it now and then to keep it on: the tour can only follow you while the screen is on.'

export const SCREEN_STAYS_ON_COPY = 'Your screen stays on during the walk.'

export function wakeLockNoticeFor(
  wakeLock: WakeLockState,
): { tone: 'active' | 'warning'; text: string } | null {
  if (wakeLock.isActive) return { tone: 'active', text: SCREEN_STAYS_ON_COPY }
  if (!wakeLock.isSupported || wakeLock.error) {
    return { tone: 'warning', text: SCREEN_MAY_SLEEP_COPY }
  }
  return null
}
