/**
 * Start-screen city cards (FAT-214): every city with its photo, a one-line
 * hook, the stop count, walk length and time, and a "Best after dark" tag for
 * the tours written as evening walks. Choosing a card loads that city.
 *
 * All the numbers come from the registry (`public/tours/index.json`), so the
 * cards render without fetching ten tours; the build checks them against
 * each tour and route.
 */

import type { CityEntry } from '../types/tour'
import { imageUrl } from '../lib/tourPaths'
import { formatCardStats, formatLicense } from '../lib/cityCard'

interface CityCardsProps {
  cities: CityEntry[]
  selectedCityId: string
  onSelect: (cityId: string) => void
}

export function CityCards({ cities, selectedCityId, onSelect }: CityCardsProps) {
  return (
    <section className="city-cards-section" aria-labelledby="city-cards-heading">
      <h2 id="city-cards-heading" className="section-heading" tabIndex={-1}>
        {cities.length} cities, all free
      </h2>
      <ul className="city-cards">
        {cities.map((city) => {
          const selected = city.id === selectedCityId
          const { card } = city
          return (
            <li key={city.id}>
              <button
                type="button"
                className={`city-card${selected ? ' selected' : ''}`}
                aria-pressed={selected}
                onClick={() => onSelect(city.id)}
              >
                <img
                  className="city-card-photo"
                  src={imageUrl(city.id, card.image.src)}
                  alt={card.image.alt}
                  width={960}
                  height={540}
                  loading="lazy"
                  decoding="async"
                />
                <span className="city-card-body">
                  <span className="city-card-name">{city.name}</span>
                  <span className="city-card-hook">{card.hook}</span>
                  <span className="city-card-stats">{formatCardStats(card)}</span>
                  {(card.afterDark || selected) && (
                    <span className="city-card-tags">
                      {card.afterDark && (
                        <span className="city-card-tag after-dark">Best after dark</span>
                      )}
                      {selected && (
                        <span className="city-card-tag current">Selected</span>
                      )}
                    </span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** One attribution line: photographer (linked to the Commons page), license. */
export function PhotoCredit({
  city,
  withCity = false,
}: {
  city: CityEntry
  withCity?: boolean
}) {
  const { image } = city.card
  return (
    <>
      {withCity ? `${city.name}: ` : 'Photo: '}
      <a href={image.sourceUrl} target="_blank" rel="noopener">
        {image.credit}
      </a>
      , {formatLicense(image.license)}
    </>
  )
}
