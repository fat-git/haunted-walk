/**
 * FAT-322: the hero city strip. Every live city is in it, in registry order,
 * with its hook and walk numbers, and photos that reuse the grid's URLs and
 * load lazily (no new requests). Same render approach as CityCards.test.tsx.
 */
/// <reference types="node" />
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CityStrip } from './CityStrip'
import { CityCards } from './CityCards'
import { formatCardStats } from '../lib/cityCard'
import type { CityRegistry } from '../types/tour'

const REGISTRY: CityRegistry = JSON.parse(
  readFileSync(new URL('../../public/tours/index.json', import.meta.url), 'utf8'),
)
const CITIES = REGISTRY.cities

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
      <CityStrip cities={CITIES} selectedCityId={selectedCityId} onSelect={() => {}} />,
    ),
  )
}

type ButtonProps = {
  children?: ReactNode
  onClick?: () => void
  'aria-pressed'?: boolean
}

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

function imgSrcs(markup: string): string[] {
  return [...markup.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1])
}

describe('CityStrip (FAT-322)', () => {
  it('has one card per live city, in registry order', () => {
    const markup = render()
    expect(markup.match(/class="city-strip-card( selected)?"/g)).toHaveLength(
      CITIES.length,
    )
    const names = [...markup.matchAll(/class="city-strip-name">([^<]+)</g)].map(
      (m) => m[1],
    )
    expect(names).toEqual(CITIES.map((city) => city.name))
    expect(markup).toContain(`aria-label="All ${CITIES.length} cities"`)
  })

  it('shows each city with its hook, stop count, length and time', () => {
    const markup = render()
    for (const city of CITIES) {
      expect(markup).toContain(city.card.hook)
      expect(markup).toContain(formatCardStats(city.card))
    }
  })

  it('reuses the grid photo URLs and lazy-loads them at fixed size', () => {
    const strip = render()
    const grid = decode(
      renderToStaticMarkup(
        <CityCards cities={CITIES} selectedCityId={CITIES[0].id} onSelect={() => {}} />,
      ),
    )
    // No new requests: every strip photo is a URL the grid already loads.
    expect(imgSrcs(strip)).toEqual(imgSrcs(grid))
    expect(strip.match(/loading="lazy"/g)).toHaveLength(CITIES.length)
    expect(strip.match(/width="960" height="540"/g)).toHaveLength(CITIES.length)
    // Decorative: the button text already names the city.
    expect(strip.match(/alt=""/g)).toHaveLength(CITIES.length)
  })

  it('links to the full city list', () => {
    expect(render()).toContain('href="#city-cards-heading"')
  })

  it('marks only the selected city as pressed, and a tap selects a city', () => {
    const markup = render(CITIES[5].id)
    expect(markup.match(/aria-pressed="true"/g)).toHaveLength(1)

    const onSelect = vi.fn()
    const tree = CityStrip({ cities: CITIES, selectedCityId: CITIES[5].id, onSelect })
    const cardButtons = buttons(tree)
    expect(cardButtons).toHaveLength(CITIES.length)
    expect(cardButtons.map((b) => b.props['aria-pressed']).indexOf(true)).toBe(5)
    cardButtons[CITIES.length - 1].props.onClick!()
    expect(onSelect).toHaveBeenCalledWith(CITIES[CITIES.length - 1].id)
  })
})
