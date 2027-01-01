/**
 * FAT-324: the ambient sound toggle in the tour header (server-rendered, as
 * the other component tests are).
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { TourHeader } from './TourHeader'
import type { Tour } from '../types/tour'

const tour = {
  id: 'test',
  name: 'Test Tour',
  description: 'A test tour.',
  stops: [{ id: 'a', name: 'Stop A' }],
} as unknown as Tour

const noop = () => {}

describe('TourHeader ambient toggle', () => {
  it('shows an unpressed toggle when ambient sound is off', () => {
    const html = renderToStaticMarkup(
      <TourHeader
        tour={tour}
        currentStopIndex={0}
        phase="active"
        ambient={{ enabled: false, toggle: noop }}
      />,
    )
    expect(html).toContain('data-testid="ambient-toggle"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('Ambient sound')
    expect(html).toContain('Off')
  })

  it('shows a pressed toggle when it is on', () => {
    const html = renderToStaticMarkup(
      <TourHeader
        tour={tour}
        currentStopIndex={0}
        phase="paused"
        ambient={{ enabled: true, toggle: noop }}
      />,
    )
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('On')
  })

  it('has no toggle where audio is unsupported or before the walk starts', () => {
    expect(
      renderToStaticMarkup(
        <TourHeader tour={tour} currentStopIndex={0} phase="active" />,
      ),
    ).not.toContain('ambient-toggle')
    expect(
      renderToStaticMarkup(
        <TourHeader
          tour={tour}
          currentStopIndex={0}
          phase="idle"
          ambient={{ enabled: false, toggle: noop }}
        />,
      ),
    ).not.toContain('ambient-toggle')
  })
})
