/**
 * Load a single city's tour data from the registry.
 *
 * The walker chooses a city (deep link `?city=<id>`, remembered choice in
 * localStorage, or the first city in the registry). Only the chosen city's
 * `tour.json` is fetched here; `useTour` fetches that same city's
 * `route.geojson` via `tour.city`. No other city's data is requested, so
 * adding cities to the registry never grows the first-visit payload.
 *
 * An unknown or missing city id falls back to the registry's first city with
 * a visible `fallbackMessage` — never a blank screen.
 */

import { registryUrl, tourUrl } from './tourPaths'
import type { CityRegistry, CityEntry, Tour } from '../types/tour'

const SELECTED_CITY_STORAGE_KEY = 'haunted-walk:selected-city'

function availableStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readSelectedCity(): string | null {
  const storage = availableStorage()
  if (!storage) return null
  try {
    return storage.getItem(SELECTED_CITY_STORAGE_KEY)
  } catch {
    return null
  }
}

/** Forget a remembered city that can no longer be opened (FAT-240). */
export function clearSelectedCity(): void {
  const storage = availableStorage()
  if (!storage) return
  try {
    storage.removeItem(SELECTED_CITY_STORAGE_KEY)
  } catch {
    // Storage blocked: nothing was remembered either.
  }
}

/** Banner shown when an old link or remembered choice names an offline city. */
export const OFFLINE_CITY_MESSAGE =
  'This tour is temporarily offline while we re-check it. Pick another city below.'

export function persistSelectedCity(cityId: string): void {
  const storage = availableStorage()
  if (!storage) return
  try {
    storage.setItem(SELECTED_CITY_STORAGE_KEY, cityId)
  } catch {
    // Storage blocked (private mode): the choice simply isn't remembered.
  }
}

/** Read `?city=<id>` from a query string, e.g. `window.location.search`. */
export function cityIdFromSearchParams(search: string): string | null {
  try {
    const params = new URLSearchParams(search)
    const id = params.get('city')
    return id === null || id === '' ? null : id
  } catch {
    return null
  }
}

/**
 * Read the city from the current URL. `?city=<id>` wins (existing share
 * links); otherwise a pre-rendered city page path `/tours/<id>/` (FAT-213)
 * selects that city. Returns null for any other path.
 */
export function cityIdFromLocation(pathname: string, search: string): string | null {
  const fromQuery = cityIdFromSearchParams(search)
  if (fromQuery) return fromQuery
  const match = /^\/tours\/([a-z0-9-]+)\/?(?:index\.html)?$/.exec(pathname)
  return match ? match[1] : null
}

export interface LoadTourResult {
  tour: Tour
  city: CityEntry
  registry: CityRegistry
  /** Set when an unknown/missing id fell back to the first city. */
  fallbackMessage: string | null
  /**
   * True when the requested or remembered city is offline (FAT-240): the app
   * shows the start screen's city picker instead of a tour for that city.
   */
  offlineCity: boolean
}

/**
 * Load the registry, resolve the city, then load that city's tour.json.
 *
 * @param requestedCityId - id from `?city=<id>` or the city picker. Null means
 *   use the remembered/localStorage choice, then the first city.
 * @param base - Vite base path override, mainly for tests.
 */
export async function loadTour(
  requestedCityId: string | null,
  base?: string,
): Promise<LoadTourResult> {
  const registryResponse = await fetch(registryUrl(base))
  if (!registryResponse.ok) {
    throw new Error(`Failed to load tour registry: ${registryResponse.status}`)
  }
  const registry: CityRegistry = await registryResponse.json()
  const cities = registry.cities
  if (!cities || cities.length === 0) {
    throw new Error('No cities found in tour registry')
  }

  // Only a city in the current registry's `cities` can ever be opened, even
  // if an older copy of its tour data is still in a cache (FAT-240).
  const offlineIds = new Set(Array.isArray(registry.offline) ? registry.offline : [])
  const liveCity = (id: string): CityEntry | undefined =>
    offlineIds.has(id) ? undefined : cities.find((candidate) => candidate.id === id)

  let city: CityEntry
  let fallbackMessage: string | null = null
  let offlineCity = false

  if (requestedCityId) {
    const found = liveCity(requestedCityId)
    if (found) {
      city = found
      persistSelectedCity(requestedCityId)
    } else {
      city = cities[0]
      offlineCity = offlineIds.has(requestedCityId)
      fallbackMessage = offlineCity
        ? OFFLINE_CITY_MESSAGE
        : `Unknown city "${requestedCityId}". Showing ${cities[0].name}.`
      if (readSelectedCity() === requestedCityId) clearSelectedCity()
    }
  } else {
    const stored = readSelectedCity()
    const found = stored ? liveCity(stored) : undefined
    city = found ?? cities[0]
    if (stored && !found) {
      clearSelectedCity()
      if (offlineIds.has(stored)) {
        offlineCity = true
        fallbackMessage = OFFLINE_CITY_MESSAGE
      }
    }
  }

  const tourResponse = await fetch(tourUrl(city.id, base))
  if (!tourResponse.ok) {
    throw new Error(`Failed to load tour: ${tourResponse.status}`)
  }
  const tour: Tour = await tourResponse.json()

  // `defaultTour` is a tour id, not a directory. Check it rather than ignore it,
  // so a registry that names a tour the city folder does not hold fails loudly.
  if (tour.id !== city.defaultTour) {
    throw new Error(
      `Registry names tour "${city.defaultTour}" for ${city.id} but its tour.json is "${tour.id}"`,
    )
  }

  return { tour, city, registry, fallbackMessage, offlineCity }
}
