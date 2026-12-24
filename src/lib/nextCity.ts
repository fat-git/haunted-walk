/**
 * "Try another city" on the completion screen (FAT-215).
 *
 * Finished cities are remembered on the device (localStorage only), so the
 * suggestion is the next city in the registry the walker hasn't finished,
 * wrapping around. If they have finished every other city, the next one in
 * the list is suggested anyway.
 */

import type { CityEntry } from '../types/tour'

export const COMPLETED_CITIES_STORAGE_KEY = 'haunted-walk:completed-cities'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function safeStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function readCompletedCities(
  storage: StorageLike | null = safeStorage(),
): string[] {
  if (!storage) return []
  try {
    const parsed: unknown = JSON.parse(
      storage.getItem(COMPLETED_CITIES_STORAGE_KEY) ?? '[]',
    )
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : []
  } catch {
    return []
  }
}

export function markCityCompleted(
  cityId: string,
  storage: StorageLike | null = safeStorage(),
): string[] {
  const done = readCompletedCities(storage)
  if (done.includes(cityId)) return done
  const next = [...done, cityId]
  try {
    storage?.setItem(COMPLETED_CITIES_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage blocked: the suggestion just won't skip finished cities.
  }
  return next
}

export function suggestNextCity(
  cities: CityEntry[],
  currentCityId: string,
  completed: string[],
): CityEntry | null {
  const index = cities.findIndex((city) => city.id === currentCityId)
  const ordered = [
    ...cities.slice(index + 1),
    ...cities.slice(0, Math.max(index, 0)),
  ].filter((city) => city.id !== currentCityId)
  if (ordered.length === 0) return null
  return ordered.find((city) => !completed.includes(city.id)) ?? ordered[0]
}
