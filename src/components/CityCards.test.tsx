/**
 * FAT-214: start-screen city cards.
 *
 * Rendered against the real shipped registry (public/tours/index.json) with
 * react-dom/server; the component holds no state, so the click contract is
 * checked by calling the buttons' handlers from the returned element tree
 * (the same approach as EndTourControl.test.tsx).
 */
/// <reference types="node" />
import { describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CityCards, PhotoCredit } from './CityCards'
import { formatCardStats, formatLicense } from '../lib/cityCard'
import type { CityRegistry } from '../types/tour'

const REGISTRY: CityRegistry = JSON.parse(
  readFileSync(new URL('../../public/tours/index.json', import.meta.url), 'utf8'),
)
const CITIES = REGISTRY.cities

/** react-dom/server escapes apostrophes and ampersands; compare on text. */
function decode(markup: string): string {
  return markup
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&')
}

function render(selectedCityId = CITIES[0].id): string {
  return decode(
    renderToStaticMarkup(
      <CityCards cities={CITIES} selectedCityId={selectedCityId} onSelect={() => {}} />,
    ),
  )
}

type ButtonProps = {
  children?: ReactNode
  onClick?: () => void
  'aria-pressed'?: boolean
}

/** Every <button> in the element tree, in order. */
function buttons(node: ReactNode): ReactElement<ButtonProps>[] {
  const found: ReactElement<ButtonProps>[] = []
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk)
    if (!isValidElement(n)) return
    const el = n as ReactElement<ButtonProps>
    if (el.type === 'button') found.push(el)
    walk(el.props.children)
  }
  walk(node)
  return found
}

describe('CityCards (FAT-214)', () => {
  it('ships a card for each owner-approved live city and none for an offline one', () => {
    // docs/live-cities.json lists every city the owner approved (FAT-282), so
    // adding a city doesn't mean editing a hard-coded count here.
    const approved = Object.keys(
      JSON.parse(
        readFileSync(new URL('../../docs/live-cities.json', import.meta.url), 'utf8'),
      ).cities,
    )
    expect(CITIES.map((city) => city.id).sort()).toEqual([...approved].sort())
    expect(render().match(/class="city-card( selected)?"/g)).toHaveLength(approved.length)
    // FAT-240 / FAT-246: offline until their tours are rebuilt.
    // Salem came back in FAT-241, Charleston in FAT-243.
    for (const id of [
      'savannah-ga',
      'san-antonio',
      'washington-dc-georgetown',
      'gettysburg-borough',
    ]) {
      expect(CITIES.some((city) => city.id === id)).toBe(false)
    }
  })

  it('shows each city with its photo, hook, stop count, length and time', () => {
    const markup = render()
    for (const city of CITIES) {
      const { card } = city
      expect(markup).toContain(city.name)
      expect(markup).toContain(card.hook)
      expect(markup).toContain(`src="/tours/${city.id}/${card.image.src}"`)
      expect(markup).toContain(`alt="${card.image.alt}"`)
      expect(markup).toContain(
        `${card.stops} stops · ${card.distanceMi} mi (${card.distanceKm} km) · about ${card.minutes} min`,
      )
    }
  })

  it('every card photo is committed in its city folder', () => {
    for (const city of CITIES) {
      const file = new URL(
        `../../public/tours/${city.id}/${city.card.image.src}`,
        import.meta.url,
      )
      expect(existsSync(file), `${city.id}: ${city.card.image.src}`).toBe(true)
    }
  })

  it('tags only the evening-walk tours as best after dark', () => {
    const markup = render()
    const afterDark = CITIES.filter((city) => city.card.afterDark)
    expect(afterDark.length).toBeGreaterThan(0)
    expect(afterDark.length).toBeLessThan(CITIES.length)
    expect(markup.match(/>Best after dark</g)).toHaveLength(afterDark.length)
  })

  it('marks only the selected city as pressed', () => {
    const selected = CITIES[3].id
    const markup = render(selected)
    expect(markup.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(markup.match(/aria-pressed="false"/g)).toHaveLength(CITIES.length - 1)
    expect(markup.match(/>Selected</g)).toHaveLength(1)

    const tree = CityCards({
      cities: CITIES,
      selectedCityId: selected,
      onSelect: () => {},
    })
    const pressed = buttons(tree).map((button) => button.props['aria-pressed'])
    expect(pressed.indexOf(true)).toBe(3)
  })

  it('lazy-loads card photos with fixed dimensions (no layout shift)', () => {
    const markup = render()
    expect(markup.match(/loading="lazy"/g)).toHaveLength(CITIES.length)
    expect(markup.match(/width="960" height="540"/g)).toHaveLength(CITIES.length)
  })

  it('choosing a card selects that city', () => {
    const onSelect = vi.fn()
    const tree = CityCards({ cities: CITIES, selectedCityId: CITIES[0].id, onSelect })
    const cardButtons = buttons(tree)
    expect(cardButtons).toHaveLength(CITIES.length)
    cardButtons[3].props.onClick!()
    expect(onSelect).toHaveBeenCalledWith(CITIES[3].id)
    cardButtons[0].props.onClick!()
    expect(onSelect).toHaveBeenLastCalledWith(CITIES[0].id)
  })
})

describe('card helpers', () => {
  it('formats stats with singular and plural stops', () => {
    const card = {
      ...CITIES[0].card,
      stops: 1,
      distanceMi: 0.6,
      distanceKm: 1,
      minutes: 10,
    }
    expect(formatCardStats(card)).toBe('1 stop · 0.6 mi (1 km) · about 10 min')
    expect(formatCardStats({ ...card, stops: 9 })).toBe(
      '9 stops · 0.6 mi (1 km) · about 10 min',
    )
  })

  it('formats licenses for the credit line', () => {
    expect(formatLicense('PD')).toBe('public domain')
    expect(formatLicense('CC0')).toBe('CC0')
    expect(formatLicense('CC-BY-2.0')).toBe('CC BY 2.0')
    expect(formatLicense('CC-BY-SA-4.0')).toBe('CC BY-SA 4.0')
  })

  it('credits the photographer with a link to the Commons file page', () => {
    for (const city of CITIES) {
      const markup = decode(renderToStaticMarkup(<PhotoCredit city={city} withCity />))
      expect(markup).toContain(`${city.name}: `)
      expect(markup).toContain(`href="${city.card.image.sourceUrl}"`)
      expect(markup).toContain(city.card.image.credit)
      expect(markup).toContain(formatLicense(city.card.image.license))
    }
  })
})
