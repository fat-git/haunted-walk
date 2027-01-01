/**
 * Executes the runtime-caching matchers of a BUILT service worker in Node.
 *
 * Workbox serializes function `urlPattern`s into sw.js via toString(), so a
 * matcher that references anything from vite.config.ts scope (e.g. BASE_PATH)
 * throws ReferenceError inside the service worker, where it is never seen by
 * typecheck, lint, tests or a string-match on sw.js.
 */

import vm from 'node:vm'
import {
  AMBIENT_AUDIO_CACHE,
  OSM_TILES_CACHE,
  TOUR_AUDIO_CACHE,
  TOUR_DATA_CACHE,
  TOUR_IMAGES_CACHE,
} from './sw-caches.mjs'

const ORIGIN = 'https://hauntedsidewalks.com'
const BASE = '/'

// [description, url, cache expected to claim it (or null for no runtime cache)]
export const MATCHER_CASES = [
  ['city tour.json', `${ORIGIN}${BASE}tours/second-city/tour.json`, TOUR_DATA_CACHE],
  [
    'city route.geojson',
    `${ORIGIN}${BASE}tours/second-city/route.geojson`,
    TOUR_DATA_CACHE,
  ],
  ['tour index.json', `${ORIGIN}${BASE}tours/index.json`, TOUR_DATA_CACHE],
  [
    'stop image (jpg)',
    `${ORIGIN}${BASE}tours/second-city/images/stop-1.jpg`,
    TOUR_IMAGES_CACHE,
  ],
  [
    'stop image (webp)',
    `${ORIGIN}${BASE}tours/second-city/images/stop-1.webp`,
    TOUR_IMAGES_CACHE,
  ],
  [
    'narration audio (webm)',
    `${ORIGIN}${BASE}tours/second-city/audio/stop-1/0.webm`,
    TOUR_AUDIO_CACHE,
  ],
  [
    'narration audio (m4a)',
    `${ORIGIN}${BASE}tours/second-city/audio/stop-1/extra-2.m4a`,
    TOUR_AUDIO_CACHE,
  ],
  [
    'narration manifest',
    `${ORIGIN}${BASE}tours/second-city/audio/manifest.json`,
    TOUR_DATA_CACHE,
  ],
  ['ambient loop (webm)', `${ORIGIN}${BASE}ambient/night-walk.webm`, AMBIENT_AUDIO_CACHE],
  ['ambient loop (m4a)', `${ORIGIN}${BASE}ambient/night-walk.m4a`, AMBIENT_AUDIO_CACHE],
  ['ambient credits', `${ORIGIN}${BASE}ambient/CREDITS.md`, null],
  ['cross-origin ambient', `https://example.com${BASE}ambient/night-walk.webm`, null],
  ['cross-origin audio', `https://example.com${BASE}tours/x/audio/s/0.webm`, null],
  ['OSM tile', 'https://a.tile.openstreetmap.org/16/12/34.png', OSM_TILES_CACHE],
  ['cross-origin tour.json', `https://example.com${BASE}tours/x/tour.json`, null],
  ['cross-origin image', `https://example.com${BASE}tours/x/a.jpg`, null],
  ['app asset', `${ORIGIN}${BASE}assets/index-abc.js`, null],
  ['path outside base', `${ORIGIN}_other/x.json`, null],
]

/** Run sw.js in a sandbox with a recording Workbox stub; return its runtime routes. */
export function loadRuntimeRoutes(swSource) {
  return runServiceWorker(swSource).routes
}

function runServiceWorker(swSource) {
  const routes = []
  const navigationRoutes = []
  const make = (name) =>
    function Stub(handler, opts) {
      this.kind = name
      this.cacheName = handler && handler.cacheName
      if (name === 'NavigationRoute') navigationRoutes.push(opts ?? {})
    }
  const workbox = new Proxy(
    {},
    {
      get: (_t, name) => {
        if (name === 'registerRoute') {
          return (matcher, strategy) => {
            routes.push({ matcher, cacheName: strategy && strategy.cacheName })
          }
        }
        return make(String(name))
      },
    },
  )
  const sandbox = {
    define: (_deps, factory) => factory(workbox),
    importScripts: () => {},
    self: {
      location: { origin: ORIGIN },
      addEventListener: () => {},
      skipWaiting: () => {},
    },
  }
  vm.runInNewContext(swSource, sandbox, { filename: 'sw.js' })
  return {
    routes: routes.filter((r) => typeof r.matcher === 'function'),
    navigationRoutes,
  }
}

// FAT-217: [navigation path + search, whether the app shell should answer it].
// Workbox's NavigationRoute tests its allowlist against pathname + search.
export const NAVIGATION_CASES = [
  ['/', true],
  ['/?city=new-orleans-fq', true],
  ['/index.html', true],
  ['/tours/new-orleans-fq/', true],
  ['/tours/new-orleans-fq', true],
  ['/tours/new-orleans-fq/index.html', true],
  ['/tours/salem-ma/?utm_source=x', true],
  ['/nowhere', false],
  ['/haunted-walk/', false],
  ['/tours/', false],
  ['/tours/a/b/', false],
  ['/tours/new-orleans-fq/tour.json', false],
  ['/sitemap.xml', false],
]

/**
 * FAT-217: the app shell must answer only real app routes, so any other
 * navigation reaches the network and gets the 404 page. Returns failures.
 */
export function checkNavigationFallback(swSource) {
  let navigationRoutes
  try {
    navigationRoutes = runServiceWorker(swSource).navigationRoutes
  } catch (error) {
    return [`sw.js could not be evaluated in Node: ${error.message}`]
  }
  if (navigationRoutes.length !== 1) {
    return [`sw.js registers ${navigationRoutes.length} navigation routes, expected 1`]
  }
  const allowlist = navigationRoutes[0].allowlist
  if (!Array.isArray(allowlist) || allowlist.length === 0) {
    return ['navigation route has no allowlist, so it answers every path']
  }
  const problems = []
  for (const [path, expected] of NAVIGATION_CASES) {
    const allowed = allowlist.some((pattern) => pattern.test(path))
    if (allowed !== expected) {
      problems.push(
        expected
          ? `navigation to ${path} does not get the app shell`
          : `navigation to ${path} gets the app shell instead of the 404 page`,
      )
    }
  }
  return problems
}

/** Returns a list of human-readable failures (empty when the matchers are sound). */
export function checkMatchers(swSource) {
  const problems = []
  let routes
  try {
    routes = loadRuntimeRoutes(swSource)
  } catch (error) {
    return [`sw.js could not be evaluated in Node: ${error.message}`]
  }
  for (const cacheName of [TOUR_DATA_CACHE, TOUR_IMAGES_CACHE, OSM_TILES_CACHE]) {
    if (!routes.some((r) => r.cacheName === cacheName)) {
      problems.push(`sw.js registers no function matcher for the ${cacheName} cache`)
    }
  }
  for (const [label, href, expected] of MATCHER_CASES) {
    const url = new URL(href)
    const sameOrigin = url.origin === ORIGIN
    const claimed = []
    for (const route of routes) {
      let matched
      try {
        matched = route.matcher({
          url,
          sameOrigin,
          request: { url: href, method: 'GET' },
        })
      } catch (error) {
        problems.push(
          `${route.cacheName} matcher threw on ${label} (${href}): ${error.name}: ${error.message}`,
        )
        continue
      }
      if (matched) claimed.push(route.cacheName)
    }
    if (expected === null && claimed.length > 0) {
      problems.push(
        `${label} must not be runtime-cached but matched: ${claimed.join(', ')}`,
      )
    } else if (expected !== null && !claimed.includes(expected)) {
      problems.push(`${label} (${href}) was not matched by the ${expected} cache`)
    } else if (expected !== null && claimed.length > 1) {
      problems.push(`${label} matched multiple caches: ${claimed.join(', ')}`)
    }
  }
  return problems
}
