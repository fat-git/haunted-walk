/**
 * FAT-215: markup of the share button states, the install prompt, and the
 * completion screen's share and next-city sections (server-rendered, as the
 * other component tests are).
 */
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ShareButton } from './ShareButton'
import { InstallPrompt, INSTALL_PROMPT_TITLE } from './InstallPrompt'
import { CompletedScreen } from './CompletedScreen'
import type { CityEntry, Tour } from '../types/tour'

const payload = {
  title: 'Haunted Sidewalks: Salem',
  text: 'Stop 1 of 9',
  url: 'https://hauntedsidewalks.com/tours/salem-ma/',
}

describe('ShareButton', () => {
  it('starts as a plain button', () => {
    const html = renderToStaticMarkup(
      <ShareButton label="Share this stop" payload={payload} />,
    )
    expect(html).toContain('Share this stop')
    expect(html).not.toContain('share-link-field')
  })

  it('confirms a copied link', () => {
    const html = renderToStaticMarkup(
      <ShareButton label="Share" payload={payload} initialOutcome="copied" />,
    )
    expect(html).toContain('Link copied')
  })

  it('shows the link to copy by hand when copying failed', () => {
    const html = renderToStaticMarkup(
      <ShareButton label="Share" payload={payload} initialOutcome="failed" />,
    )
    expect(html).toContain('share-link-field')
    expect(html).toContain(payload.url)
  })
})

describe('InstallPrompt', () => {
  const handlers = { onInstall: vi.fn(), onDismiss: vi.fn() }

  it('renders nothing when closed or when install is not possible', () => {
    expect(
      renderToStaticMarkup(<InstallPrompt open={false} mode="native" {...handlers} />),
    ).toBe('')
    expect(renderToStaticMarkup(<InstallPrompt open mode="none" {...handlers} />)).toBe(
      '',
    )
  })

  it('offers the browser install dialog where supported', () => {
    const html = renderToStaticMarkup(<InstallPrompt open mode="native" {...handlers} />)
    expect(html).toContain(INSTALL_PROMPT_TITLE)
    expect(html).toContain('Add to Home Screen</button>')
    expect(html).toContain('Not now')
  })

  it('gives the Share-menu steps on iOS, with no install button', () => {
    const html = renderToStaticMarkup(<InstallPrompt open mode="ios" {...handlers} />)
    expect(html).toContain('<strong>Share</strong>')
    expect(html).toContain('<strong>Add to Home Screen</strong>')
    expect(html).not.toContain('Add to Home Screen</button>')
    expect(html).toContain('Got it')
  })
})

describe('CompletedScreen', () => {
  const card = {
    hook: 'Gallows Hill and the witch trials.',
    stops: 2,
    distanceKm: 2,
    distanceMi: 1.2,
    minutes: 30,
    image: { src: 'card.jpg', alt: 'x', credit: 'x', license: 'CC0', sourceUrl: 'x' },
  } as CityEntry['card']
  const cities: CityEntry[] = [
    { id: 'salem-ma', name: 'Salem', defaultTour: 't', description: '', card },
    { id: 'boston', name: 'Boston', defaultTour: 'b', description: '', card },
  ]
  const tour = {
    id: 't',
    name: 'Salem Witch Walk',
    stops: [
      { id: 's1', name: 'One' },
      { id: 's2', name: 'Two' },
    ],
  } as Tour

  it('offers sharing, the card, and another city to try', () => {
    const html = renderToStaticMarkup(
      <CompletedScreen
        tour={tour}
        city={cities[0]}
        cities={cities}
        onRestart={vi.fn()}
        onTryCity={vi.fn()}
        progress={{ stopsVisited: [], quizzesCorrect: [], challengesDone: [] }}
        rank="Ghost seeker"
      />,
    )
    expect(html).toContain('Share your walk')
    expect(html).toContain('I walked all 2 stops of Salem')
    expect(html).toContain('>Share</button>')
    expect(html).toContain('Try another city next')
    expect(html).toContain('See the Boston walk')
  })
})
