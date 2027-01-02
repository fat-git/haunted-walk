/**
 * FAT-66: city selection for `loadTour`.
 *
 * Uses a two-city registry fixture (never added to the shipped registry) and
 * stubs `fetch` so no network is required. Covers: explicit city selection,
 * the `?city=<id>` deep link, the remembered localStorage choice, the
 * unknown-id fallback to the first city with a visible message, and the
 * `tour.id === city.defaultTour` guard.
 */
/// <reference types="node" />
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import {
  loadTour,
  cityIdFromLocation,
  cityIdFromSearchParams,
  readSelectedCity,
  persistSelectedCity,
  OFFLINE_CITY_MESSAGE,
  unavailableCityMessage,
  type LoadTourResult,
} from './loadTour'
import type { CityCard, CityRegistry, Tour } from '../types/tour'

const ALPHA_TOUR: Tour = {
  schemaVersion: 1,
  id: 'alpha-tour',
  city: 'alpha-city',
  name: 'Alpha Ghosts',
  description: 'A tour of Alpha City.',
  stops: [],
} as Tour

const BETA_TOUR: Tour = {
  schemaVersion: 1,
  id: 'beta-tour',
  city: 'beta-city',
  name: 'Beta Ghosts',
  description: 'A tour of Beta City.',
  stops: [],
} as Tour

const TEST_CARD: CityCard = {
  hook: 'A test hook.',
  stops: 1,
  distanceKm: 1,
  distanceMi: 0.6,
  minutes: 10,
  image: {
    src: 'card.jpg',
    alt: 'A test photo.',
    credit: 'Tester',
    license: 'CC0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
  },
}

const REGISTRY: CityRegistry = {
  schemaVersion: 1,
  cities: [
    {
      id: 'alpha-city',
      name: 'Alpha City',
      defaultTour: 'alpha-tour',
      description: 'First city',
      card: TEST_CARD,
    },
    {
      id: 'beta-city',
      name: 'Beta City',
      defaultTour: 'beta-tour',
      description: 'Second city',
      card: TEST_CARD,
    },
  ],
}

const ROUTES: Record<string, unknown> = {
  '/tours/index.json': REGISTRY,
  '/tours/alpha-city/tour.json': ALPHA_TOUR,
  '/tours/beta-city/tour.json': BETA_TOUR,
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function installFetch() {
  const fetch = (input: string) => {
    const body = ROUTES[String(input)]
    if (body === undefined) return new Response(null, { status: 404 })
    return jsonResponse(body)
  }
  vi.stubGlobal('fetch', fetch)
}

function installStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    } as unknown as Storage,
  })
  return store
}

beforeEach(() => {
  installFetch()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('loadTour city selection', () => {
  it('loads the requested city and validates defaultTour', async () => {
    const result: LoadTourResult = await loadTour('beta-city', '/')
    expect(result.city.id).toBe('beta-city')
    expect(result.tour.id).toBe('beta-tour')
    expect(result.tour.name).toBe('Beta Ghosts')
    expect(result.fallbackMessage).toBeNull()
  })

  it('defaults to the first city when no id is requested', async () => {
    const result = await loadTour(null, '/')
    expect(result.city.id).toBe('alpha-city')
    expect(result.tour.id).toBe('alpha-tour')
    expect(result.fallbackMessage).toBeNull()
  })

  it('falls back to the first city with a visible message for an unknown id', async () => {
    const result = await loadTour('nope-city', '/')
    expect(result.city.id).toBe('alpha-city')
    expect(result.tour.id).toBe('alpha-tour')
    expect(result.fallbackMessage).toBe('Unknown city "nope-city". Showing Alpha City.')
  })

  it('throws when the registry names a tour the tour.json does not hold', async () => {
    const mismatched: CityRegistry = {
      schemaVersion: 1,
      cities: [
        {
          id: 'alpha-city',
          name: 'Alpha City',
          defaultTour: 'does-not-exist',
          description: 'x',
          card: TEST_CARD,
        },
      ],
    }
    vi.stubGlobal('fetch', (input: string) => {
      if (String(input) === '/tours/index.json') return jsonResponse(mismatched)
      return jsonResponse(ALPHA_TOUR) // tour.json id is alpha-tour, not does-not-exist
    })
    await expect(loadTour('alpha-city', '/')).rejects.toThrow(
      /Registry names tour "does-not-exist"/,
    )
  })

  it('throws when the registry has no cities', async () => {
    vi.stubGlobal('fetch', () => jsonResponse({ schemaVersion: 1, cities: [] }))
    await expect(loadTour(null, '/')).rejects.toThrow('No cities found in tour registry')
  })
})

describe('loadTour remembers the choice in localStorage', () => {
  it('uses the stored city when no id is requested', async () => {
    installStorage()
    const result = await loadTour(null, '/')
    expect(result.city.id).toBe('alpha-city') // nothing stored yet -> first city

    // Pick beta explicitly; it should be persisted.
    await loadTour('beta-city', '/')
    expect(readSelectedCity()).toBe('beta-city')

    // Now no id -> the remembered choice wins.
    const remembered = await loadTour(null, '/')
    expect(remembered.city.id).toBe('beta-city')
    expect(remembered.tour.id).toBe('beta-tour')
  })
})

describe('cityIdFromSearchParams', () => {
  it('parses a city deep link', () => {
    expect(cityIdFromSearchParams('?city=beta-city')).toBe('beta-city')
    expect(cityIdFromSearchParams('?city=alpha-city&other=1')).toBe('alpha-city')
  })

  it('returns null when there is no city param', () => {
    expect(cityIdFromSearchParams('')).toBeNull()
    expect(cityIdFromSearchParams('?other=1')).toBeNull()
    expect(cityIdFromSearchParams('?city=')).toBeNull()
  })
})

describe('cityIdFromLocation', () => {
  it('reads a pre-rendered city page path', () => {
    expect(cityIdFromLocation('/tours/salem-ma/', '')).toBe('salem-ma')
    expect(cityIdFromLocation('/tours/salem-ma', '')).toBe('salem-ma')
    expect(cityIdFromLocation('/tours/salem-ma/index.html', '')).toBe('salem-ma')
  })

  it('keeps ?city= links working and lets them win', () => {
    expect(cityIdFromLocation('/', '?city=beta-city')).toBe('beta-city')
    expect(cityIdFromLocation('/tours/salem-ma/', '?city=beta-city')).toBe('beta-city')
  })

  it('ignores other paths, including tour data files', () => {
    expect(cityIdFromLocation('/', '')).toBeNull()
    expect(cityIdFromLocation('/tours/salem-ma/tour.json', '')).toBeNull()
    expect(cityIdFromLocation('/tours/', '')).toBeNull()
    expect(cityIdFromLocation('/other/salem-ma/', '')).toBeNull()
  })
})

describe('offline cities (FAT-240)', () => {
  // gamma-city is offline, but its old tour.json is still fetchable, as it
  // would be from a returning visitor's service-worker cache.
  const OFFLINE_REGISTRY: CityRegistry = { ...REGISTRY, offline: ['gamma-city'] }
  const GAMMA_TOUR = { ...ALPHA_TOUR, id: 'gamma-tour', city: 'gamma-city' }
  const requested: string[] = []

  beforeEach(() => {
    requested.length = 0
    const routes: Record<string, unknown> = {
      ...ROUTES,
      '/tours/index.json': OFFLINE_REGISTRY,
      '/tours/gamma-city/tour.json': GAMMA_TOUR,
    }
    vi.stubGlobal('fetch', (input: string) => {
      requested.push(String(input))
      const body = routes[String(input)]
      return body === undefined ? new Response(null, { status: 404 }) : jsonResponse(body)
    })
  })

  it('never opens an offline city from a link, even with its data cached', async () => {
    const result = await loadTour('gamma-city', '/')
    expect(result.city.id).toBe('alpha-city')
    expect(result.offlineCity).toBe(true)
    expect(result.fallbackMessage).toBe(OFFLINE_CITY_MESSAGE)
    expect(requested).not.toContain('/tours/gamma-city/tour.json')
  })

  it('forgets a remembered offline city and shows the notice', async () => {
    installStorage()
    persistSelectedCity('gamma-city')
    const result = await loadTour(null, '/')
    expect(result.city.id).toBe('alpha-city')
    expect(result.offlineCity).toBe(true)
    expect(result.fallbackMessage).toBe(OFFLINE_CITY_MESSAGE)
    expect(readSelectedCity()).toBeNull()
    expect(requested).not.toContain('/tours/gamma-city/tour.json')
  })

  it('forgets a remembered city that is no longer registered at all', async () => {
    installStorage()
    persistSelectedCity('gone-city')
    const result = await loadTour(null, '/')
    expect(result.city.id).toBe('alpha-city')
    expect(result.offlineCity).toBe(false)
    expect(readSelectedCity()).toBeNull()
  })

  it('treats an id listed as offline as offline even if it is also in cities', async () => {
    const both: CityRegistry = { ...REGISTRY, offline: ['beta-city'] }
    vi.stubGlobal('fetch', (input: string) =>
      String(input) === '/tours/index.json'
        ? jsonResponse(both)
        : installFetchBody(input),
    )
    const result = await loadTour('beta-city', '/')
    expect(result.city.id).toBe('alpha-city')
    expect(result.offlineCity).toBe(true)
  })

  it('keeps live cities working', async () => {
    const result = await loadTour('beta-city', '/')
    expect(result.city.id).toBe('beta-city')
    expect(result.offlineCity).toBe(false)
    expect(result.fallbackMessage).toBeNull()
  })
})

function installFetchBody(input: string): Response {
  const body = ROUTES[String(input)]
  return body === undefined ? new Response(null, { status: 404 }) : jsonResponse(body)
}

describe('loadTour offline, for a city never opened on this device (FAT-293)', () => {
  /** Like the service worker offline: only `cached` paths answer; the rest reject. */
  function offlineFetch(cached: string[]) {
    vi.stubGlobal('fetch', (input: string) => {
      const path = String(input)
      if (!cached.includes(path)) return Promise.reject(new TypeError('Failed to fetch'))
      return Promise.resolve(jsonResponse(ROUTES[path]))
    })
  }
  const [alpha, beta] = REGISTRY.cities

  it('falls back to the first city with a notice instead of failing', async () => {
    installStorage()
    offlineFetch(['/tours/index.json', '/tours/alpha-city/tour.json'])
    const result = await loadTour('beta-city', '/')
    expect(result.city.id).toBe('alpha-city')
    expect(result.tour.id).toBe('alpha-tour')
    expect(result.unavailableCity).toBe(true)
    expect(result.offlineCity).toBe(false)
    expect(result.fallbackMessage).toBe(unavailableCityMessage(beta, alpha))
  })

  it('does not remember a city that failed to load, so later reloads still work', async () => {
    installStorage()
    offlineFetch(['/tours/index.json', '/tours/alpha-city/tour.json'])
    await loadTour('beta-city', '/')
    expect(readSelectedCity()).toBeNull()
    const reload = await loadTour(null, '/')
    expect(reload.city.id).toBe('alpha-city')
    expect(reload.fallbackMessage).toBeNull()
  })

  it('falls back to the city the walker had open before the first city', async () => {
    const THIRD = {
      ...beta,
      id: 'gamma-city',
      name: 'Gamma City',
      defaultTour: 'gamma-tour',
    }
    const registry = { ...REGISTRY, cities: [...REGISTRY.cities, THIRD] }
    installStorage()
    persistSelectedCity('beta-city')
    vi.stubGlobal('fetch', (input: string) => {
      const path = String(input)
      if (path === '/tours/index.json') return Promise.resolve(jsonResponse(registry))
      if (path === '/tours/beta-city/tour.json')
        return Promise.resolve(jsonResponse(BETA_TOUR))
      return Promise.reject(new TypeError('Failed to fetch'))
    })
    const result = await loadTour('gamma-city', '/')
    expect(result.city.id).toBe('beta-city')
    expect(result.unavailableCity).toBe(true)
    expect(result.fallbackMessage).toBe(unavailableCityMessage(THIRD, beta))
    expect(readSelectedCity()).toBe('beta-city')
  })

  it('still loads a city whose data is cached, and remembers it', async () => {
    installStorage()
    offlineFetch(['/tours/index.json', '/tours/beta-city/tour.json'])
    const result = await loadTour('beta-city', '/')
    expect(result.city.id).toBe('beta-city')
    expect(result.unavailableCity).toBe(false)
    expect(readSelectedCity()).toBe('beta-city')
  })

  it('throws when no city can be loaded at all', async () => {
    installStorage()
    offlineFetch(['/tours/index.json'])
    await expect(loadTour('beta-city', '/')).rejects.toThrow('Failed to fetch')
  })

  it('does not hide a registry/tour mismatch behind the fallback', async () => {
    vi.stubGlobal('fetch', (input: string) => {
      const path = String(input)
      if (path === '/tours/index.json') return Promise.resolve(jsonResponse(REGISTRY))
      return Promise.resolve(jsonResponse(ALPHA_TOUR))
    })
    await expect(loadTour('beta-city', '/')).rejects.toThrow(/Registry names tour/)
  })
})
