/**
 * Screen shown when tour is completed.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CityEntry, Tour } from '../types/tour'
import { computeSummary, type VisitProgress } from '../lib/progress'
import { cityShareUrl, completionShareText, SITE_ORIGIN } from '../lib/share'
import { completionCardContent } from '../lib/completionCard'
import { markCityCompleted, readCompletedCities, suggestNextCity } from '../lib/nextCity'
import { formatCardStats } from '../lib/cityCard'
import { ShareButton } from './ShareButton'
import { CompletionCard } from './CompletionCard'

interface CompletedScreenProps {
  tour: Tour
  city: CityEntry
  cities: CityEntry[]
  onRestart: () => void
  onTryCity: (cityId: string) => void
  progress: VisitProgress
  rank: string
}

export function CompletedScreen({
  tour,
  city,
  cities,
  onRestart,
  onTryCity,
  progress,
  rank,
}: CompletedScreenProps) {
  const summary = useMemo(
    () => computeSummary(progress, tour.stops.length),
    [progress, tour.stops.length],
  )

  // The card's date is the moment the walk was finished, fixed for this screen.
  const [finishedAt] = useState(() => new Date())
  const cardContent = useMemo(
    () =>
      completionCardContent({
        totalStops: tour.stops.length,
        cityName: city.name,
        tourName: tour.name,
        rank,
        date: finishedAt,
        site: new URL(SITE_ORIGIN).host,
      }),
    [tour.stops.length, city.name, tour.name, rank, finishedAt],
  )

  const getCardFile = useRef<(() => Promise<File | null>) | null>(null)
  const handleCardReady = useCallback((getFile: () => Promise<File | null>) => {
    getCardFile.current = getFile
  }, [])
  const getFiles = useCallback(async () => {
    const file = await getCardFile.current?.()
    return file ? [file] : undefined
  }, [])

  // Cities finished on this device before this one, so the suggestion skips
  // them; this city is remembered as finished for next time.
  const [completedCities] = useState(() => readCompletedCities())
  useEffect(() => {
    markCityCompleted(city.id)
  }, [city.id])

  const shareText = completionShareText(tour.stops.length, city.name)
  const nextCity = suggestNextCity(cities, city.id, completedCities)

  return (
    <div className="completed-screen">
      <div className="completion-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="64" height="64">
          <path
            d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"
            fill="currentColor"
          />
        </svg>
      </div>

      <h2>Tour Complete</h2>
      <p className="completion-message">
        You've walked all {tour.stops.length} stops of <strong>{tour.name}</strong>.
        Thanks for joining the walk.
      </p>

      <section className="completion-share" aria-labelledby="completion-share-title">
        <h3 id="completion-share-title">Share your walk</h3>
        <CompletionCard
          cityId={city.id}
          content={cardContent}
          onReady={handleCardReady}
        />
        <ShareButton
          label="Share"
          className="btn btn-primary"
          payload={{
            title: `Haunted Sidewalks: ${city.name}`,
            text: shareText,
            url: cityShareUrl(city.id),
          }}
          getFiles={getFiles}
        />
      </section>

      {nextCity && (
        <section className="next-city" aria-labelledby="next-city-title">
          <h3 id="next-city-title">Try another city next</h3>
          <p className="next-city-name">
            <strong>{nextCity.name}</strong>
          </p>
          <p className="next-city-hook">{nextCity.card.hook}</p>
          <p className="next-city-stats">{formatCardStats(nextCity.card)}</p>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => onTryCity(nextCity.id)}
          >
            See the {nextCity.name} walk
          </button>
        </section>
      )}

      <div className="tour-summary">
        <h3>Stops visited</h3>
        <ul>
          {tour.stops.map((stop, index) => (
            <li key={stop.id}>
              <span className="summary-stop-number">{index + 1}</span>
              <span className="summary-stop-name">{stop.name}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="visit-progress-summary">
        <h3>Your progress</h3>
        <p className="rank-display">
          <strong>{rank}</strong>
        </p>
        <p className="summary-text">{summary}</p>
      </div>

      <button className="btn btn-primary" onClick={onRestart} type="button">
        Start Over
      </button>

      <p className="footer-note">
        Map data ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
          OpenStreetMap
        </a>{' '}
        contributors
      </p>
    </div>
  )
}
