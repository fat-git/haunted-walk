/**
 * FAT-47 rendering test: the start page's stop list is driven entirely by
 * tour data (name + address per stop) and offers a "Start here" jump action
 * per stop, with the existing "Start Tour" button still present.
 *
 * FAT-66 addition: when the registry has more than one city the page offers a
 * city picker; with a single city it renders exactly as before (no picker).
 *
 * FAT-214: the city picker is now a card per city (see CityCards.test.tsx),
 * and the screen opens with a trust line and the selected city's photo, hook,
 * walk numbers and a narration sample, all before any permission.
 *
 * Renders the real component against the real shipped tour.json with
 * react-dom/server, so no DOM or new dependencies are needed.
 */
/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { StartScreen } from './StartScreen'
import { OFFLINE_CITY_MESSAGE } from '../lib/loadTour'
import { OFFLINE_NOTE } from '../lib/cityCard'
import type { Tour, CityEntry, CityRegistry } from '../types/tour'

const TOUR: Tour = JSON.parse(
  readFileSync(
    new URL('../../public/tours/new-orleans-fq/tour.json', import.meta.url),
    'utf8',
  ),
)

const REGISTRY: CityRegistry = JSON.parse(
  readFileSync(new URL('../../public/tours/index.json', import.meta.url), 'utf8'),
)

const CITY: CityEntry = REGISTRY.cities.find((city) => city.id === 'new-orleans-fq')!

/** react-dom/server escapes apostrophes and ampersands; compare on text. */
function decode(markup: string): string {
  return markup
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&')
}

function renderStartScreen(
  props: Partial<Parameters<typeof StartScreen>[0]> = {},
): string {
  return decode(
    renderToStaticMarkup(
      <StartScreen
        tour={TOUR}
        city={CITY}
        cities={[CITY]}
        onStartTour={() => {}}
        onStartAtStop={() => {}}
        onCityChange={() => {}}
        wakeLockSupported={true}
        speechSupported={true}
        fallbackMessage={null}
        {...props}
      />,
    ),
  )
}

describe('StartScreen stop list', () => {
  const markup = renderStartScreen()

  it('renders every stop from tour.json with name, address, and a jump action', () => {
    for (const [index, stop] of TOUR.stops.entries()) {
      expect(markup).toContain(stop.name)
      expect(markup).toContain(stop.address)
      expect(markup).toContain(`Start the tour at stop ${index + 1}: ${stop.name}`)
    }
    const startHereCount = markup.match(/>Start here</g) ?? []
    expect(startHereCount).toHaveLength(TOUR.stops.length)
  })

  it('keeps the original Start Tour button for starting at stop 1', () => {
    expect(markup).toContain('>Start Tour</button>')
  })

  it('keeps the per-stop maps deep links', () => {
    for (const stop of TOUR.stops) {
      expect(markup).toContain(`Open ${stop.name} in Google Maps`)
      expect(markup).toContain(`Open ${stop.name} in Apple Maps`)
    }
  })
})

describe('StartScreen city choice (FAT-66, cards since FAT-214)', () => {
  it('renders no city cards when the registry has a single city', () => {
    const markup = renderStartScreen()
    expect(markup).not.toContain('class="city-cards"')
    expect(markup).not.toContain('Photo credits')
  })

  it('renders a card for every registered city when there is more than one', () => {
    const markup = renderStartScreen({ cities: REGISTRY.cities })
    expect(markup).toContain('class="city-cards"')
    expect(markup).toContain(`${REGISTRY.cities.length} cities, all free`)
    for (const city of REGISTRY.cities) {
      expect(markup).toContain(city.name)
      expect(markup).toContain(city.card.hook)
    }
    expect(markup).not.toContain('<select id="city-picker"')
  })

  it('credits every card photo', () => {
    const markup = renderStartScreen({ cities: REGISTRY.cities })
    expect(markup).toContain('Photo credits')
    for (const city of REGISTRY.cities) {
      expect(markup).toContain(`href="${city.card.image.sourceUrl}"`)
    }
  })

  it('shows the fallback banner when an unknown city id was requested', () => {
    const markup = renderStartScreen({
      fallbackMessage: 'Unknown city "nowhere". Showing New Orleans French Quarter.',
    })
    expect(markup).toContain('Unknown city "nowhere"')
    expect(markup).toContain('Showing New Orleans French Quarter')
  })

  it('shows the offline notice right above the city picker (FAT-240)', () => {
    const markup = renderStartScreen({
      cities: REGISTRY.cities,
      fallbackMessage: OFFLINE_CITY_MESSAGE,
      offlineCity: true,
    })
    const notice = markup.indexOf('id="offline-city-notice"')
    expect(notice).toBeGreaterThan(-1)
    expect(markup).toContain('temporarily offline while we re-check it')
    expect(markup.match(/class="fallback-banner"/g)).toHaveLength(1)
    expect(markup.indexOf('class="city-cards"')).toBeGreaterThan(notice)
  })
})

describe('StartScreen first impression (FAT-214)', () => {
  const markup = renderStartScreen({ cities: REGISTRY.cities })

  it('has one page heading and a trust line', () => {
    expect(markup.match(/<h1[ >]/g)).toHaveLength(1)
    expect(markup).toContain('aria-label="About this app"')
    for (const point of [
      'Free',
      'No account',
      'Offline once started',
      'No ad tracking',
    ]) {
      expect(markup).toContain(`<li>${point}</li>`)
    }
    expect(markup).not.toContain('Works offline')
    // FAT-249: the chip's caveats are spelled out under the Start button.
    expect(markup).toContain(OFFLINE_NOTE)
  })

  it('features the selected city with photo, hook, walk numbers and credit', () => {
    const { card } = CITY
    expect(markup).toContain(`src="/tours/${CITY.id}/${card.image.src}"`)
    expect(markup).toContain('fetchPriority="high"')
    expect(markup).toContain(card.hook)
    expect(markup).toContain(
      `${card.stops} stops · ${card.distanceMi} mi (${card.distanceKm} km) · about ${card.minutes} min`,
    )
    expect(markup).toContain(`href="${card.image.sourceUrl}"`)
  })

  it('offers the narration sample before Start Tour', () => {
    const sampleAt = markup.indexOf('Hear a sample (')
    const startAt = markup.indexOf('>Start Tour</button>')
    expect(sampleAt).toBeGreaterThan(-1)
    expect(startAt).toBeGreaterThan(sampleAt)
  })

  it('says what happens after Start Tour', () => {
    expect(markup).toContain(
      'Next: a short safety note, then you choose whether to share your location.',
    )
  })

  it('tags the selected city when it is an evening walk', () => {
    const evening = REGISTRY.cities.find((city) => city.card.afterDark)!
    const tour: Tour = JSON.parse(
      readFileSync(
        new URL(`../../public/tours/${evening.id}/tour.json`, import.meta.url),
        'utf8',
      ),
    )
    const eveningMarkup = renderStartScreen({ tour, city: evening })
    expect(eveningMarkup).toContain('>Best after dark<')
    expect(markup.match(/>Best after dark</g)?.length ?? 0).toBe(
      REGISTRY.cities.filter((city) => city.card.afterDark).length,
    )
  })

  it('keeps the FAT-43/FAT-49 audio tools, folded under audio settings', () => {
    expect(markup).toContain('Voice, speed and sound check')
    expect(markup).toContain('Test audio')
  })
})
