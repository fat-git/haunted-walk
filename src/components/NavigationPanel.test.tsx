/**
 * FAT-76 item 1: NavigationPanel shows a weak-GPS hint when the latest fix
 * accuracy is worse than minAccuracyM (50 m). The geofence threshold itself is
 * not loosened; the hint only.
 *
 * Rendered with react-dom/server so no DOM is needed.
 */

/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { NavigationPanel } from './NavigationPanel'
import type { Tour, TourStop } from '../types/tour'
import type { StopGuidance } from '../lib/jump'
import type { WakeLockState } from '../hooks/useWakeLock'

const TOUR: Tour = JSON.parse(
  readFileSync(
    new URL('../../public/tours/new-orleans-fq/tour.json', import.meta.url),
    'utf8',
  ),
)

const STOP: TourStop = TOUR.stops[0]

const GUIDANCE: StopGuidance = {
  mode: 'leg',
  maneuver: null,
  straightLineM: null,
  bearing: null,
}

const WAKE_LOCK: WakeLockState = { isSupported: false, isActive: false, error: null }

function renderPanel(props: Partial<Parameters<typeof NavigationPanel>[0]> = {}): string {
  return renderToStaticMarkup(
    <NavigationPanel
      tour={TOUR}
      currentStopIndex={0}
      currentStop={STOP}
      guidance={GUIDANCE}
      distanceToNextStopM={null}
      isAtStop={false}
      isOffRoute={false}
      routeLoaded={true}
      routeError={null}
      gpsSupported={true}
      gpsPermission={'granted'}
      gpsWatching={true}
      gpsAccuracyM={null}
      gpsError={null}
      wakeLock={WAKE_LOCK}
      onEnableLocation={() => {}}
      {...props}
    />,
  )
}

describe('NavigationPanel weak-GPS hint', () => {
  it('shows the hint when the latest accuracy is worse than minAccuracyM', () => {
    const markup = renderPanel({ gpsAccuracyM: 99 })
    expect(markup).toContain('GPS is weak here, so narration may not start by itself.')
    expect(markup).toContain('Tap Play Stop to hear this stop.')
  })

  it('does not show the hint when accuracy is good or unknown', () => {
    const good = renderPanel({ gpsAccuracyM: 8 })
    expect(good).not.toContain('GPS is weak here')

    const unknown = renderPanel({ gpsAccuracyM: null })
    expect(unknown).not.toContain('GPS is weak here')
  })

  it('still prints the normal Location on readout for a good fix', () => {
    const markup = renderPanel({ gpsAccuracyM: 12 })
    expect(markup).toContain('Location on · ±12 m')
  })
})

describe('NavigationPanel wake-lock notice (FAT-322)', () => {
  const SLEEP = 'Your screen may turn off during the walk.'

  it('explains the screen may turn off, without the raw error name', () => {
    const failed = renderPanel({
      wakeLock: { isSupported: true, isActive: false, error: 'NotAllowedError' },
    })
    expect(failed).toContain(SLEEP)
    expect(failed).toContain('Tap it now and then to keep it on')
    expect(failed).not.toContain('NotAllowedError')
    expect(failed).not.toMatch(/wake lock/i)
    expect(failed).toContain('wake-lock-pill warning')

    const unsupported = renderPanel({
      wakeLock: { isSupported: false, isActive: false, error: null },
    })
    expect(unsupported).toContain(SLEEP)
    expect(unsupported).not.toMatch(/wake lock/i)
  })

  it('says the screen stays on while the lock is held', () => {
    const markup = renderPanel({
      wakeLock: { isSupported: true, isActive: true, error: null },
    })
    expect(markup).toContain('Your screen stays on during the walk.')
    expect(markup).not.toContain(SLEEP)
  })

  it('shows nothing while the request is still pending', () => {
    const markup = renderPanel({
      wakeLock: { isSupported: true, isActive: false, error: null },
    })
    expect(markup).not.toContain('wake-lock-pill')
    expect(markup).not.toContain(SLEEP)
  })
})
