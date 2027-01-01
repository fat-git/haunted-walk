/**
 * FAT-322: a swipeable row of every live city inside the phone hero, so a
 * first-time visitor at 390px sees (and can tap) all of them without
 * scrolling past the featured city.
 *
 * Same registry data as the full city cards below (`CityCards`), and the same
 * photo URLs, so it adds no network requests: each photo is fetched once and
 * shared with the grid. Photos are lazy, so only the cards on screen load.
 * Wide screens hide the strip (CSS) and keep the grid layout.
 */

import type { CityEntry } from '../types/tour'
import { imageUrl } from '../lib/tourPaths'
import { formatCardStats } from '../lib/cityCard'

interface CityStripProps {
  cities: CityEntry[]
  selectedCityId: string
  onSelect: (cityId: string) => void
}

export function CityStrip({ cities, selectedCityId, onSelect }: CityStripProps) {
  return (
    <nav className="city-strip" aria-label={`All ${cities.length} cities`}>
      <p className="city-strip-label">
        <span>{cities.length} cities, all free · swipe</span>
        <a href="#city-cards-heading">See them all</a>
      </p>
      <ul className="city-strip-list">
        {cities.map((city) => {
          const selected = city.id === selectedCityId
          const { card } = city
          return (
            <li key={city.id}>
              <button
                type="button"
                className={`city-strip-card${selected ? ' selected' : ''}`}
                aria-pressed={selected}
                onClick={() => onSelect(city.id)}
              >
                <img
                  className="city-strip-photo"
                  src={imageUrl(city.id, card.image.src)}
                  alt=""
                  width={960}
                  height={540}
                  loading="lazy"
                  decoding="async"
                />
                <span className="city-strip-body">
                  <span className="city-strip-name">{city.name}</span>
                  <span className="city-strip-hook">{card.hook}</span>
                  <span className="city-strip-stats">{formatCardStats(card)}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
