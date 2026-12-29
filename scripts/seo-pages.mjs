/**
 * Build-time SEO and share-preview pages (FAT-213).
 *
 * The app is a client-rendered SPA, so the served HTML used to be an empty
 * `#root`: search engines and link-preview bots (which never run JS) saw only
 * a New-Orleans-only description and a relative placeholder image. This module
 * turns the committed tour data into:
 *
 *  - static start-page text (every city, with links) injected into `#root`;
 *  - one pre-rendered page per city at `/tours/<city-id>/` with its own title,
 *    description, canonical URL, absolute OG/Twitter image, walk length, stop
 *    list and a short story excerpt. The page is the normal app shell, so the
 *    same URL also opens the tour in the app (see `cityIdFromLocation`);
 *  - `sitemap.xml` listing the start page and every city page.
 *
 * React's `createRoot().render()` replaces the static `#root` children on load,
 * so the text never duplicates the app UI. Everything here is pure (strings in,
 * strings out) so it can be unit-tested without a build; the Vite plugin in
 * vite.config.ts only does the file IO.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The one production origin. Share/OG URLs must be absolute. */
export const SITE_ORIGIN = 'https://hauntedsidewalks.com'
export const SITE_NAME = 'Haunted Sidewalks'

/** Share images are 1200x630 JPEGs committed under public/og/. */
export const SHARE_IMAGE_WIDTH = 1200
export const SHARE_IMAGE_HEIGHT = 630

/** Must match NARRATION_WPM in src/lib/tourEstimate.ts. */
const NARRATION_WPM = 150

/** Placeholders in index.html replaced at build (and dev) time. */
export const HEAD_PLACEHOLDER = '<!--seo:head-->'
export const ROOT_PLACEHOLDER = '<!--seo:root-->'

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function cityPagePath(cityId) {
  return `/tours/${cityId}/`
}

export function shareImagePath(cityId) {
  return cityId ? `/og/${cityId}.jpg` : '/og/site.jpg'
}

export function absoluteUrl(path) {
  return `${SITE_ORIGIN}${path}`
}

/**
 * Read the registry plus every city's tour.json and route.geojson.
 * `publicDir` is the Vite public dir (tour data lives in public/tours/).
 */
export function loadCityData(publicDir) {
  const toursDir = join(publicDir, 'tours')
  const registry = JSON.parse(readFileSync(join(toursDir, 'index.json'), 'utf8'))
  return registry.cities.map((city) => {
    const tour = JSON.parse(readFileSync(join(toursDir, city.id, 'tour.json'), 'utf8'))
    const routePath = join(toursDir, city.id, 'route.geojson')
    const route = existsSync(routePath)
      ? JSON.parse(readFileSync(routePath, 'utf8'))
      : null
    return { city, tour, route }
  })
}

function wordCount(text) {
  return text.split(/\s+/).filter((word) => word.length > 0).length
}

/**
 * Walk length from the committed route (same inputs as the in-app estimate):
 * distance in km and miles, and total minutes (walking + narration) rounded to
 * the nearest 5. Returns null fields when the route is missing.
 */
export function walkStats(tour, route) {
  const maneuvers = route?.metadata?.maneuvers ?? []
  if (maneuvers.length === 0) {
    return { distanceKm: null, distanceMi: null, minutes: null }
  }
  const distanceM = maneuvers.reduce((sum, m) => sum + m.distanceM, 0)
  const walkingS = maneuvers.reduce((sum, m) => sum + m.durationS, 0)
  const narrationS = tour.stops.reduce(
    (sum, stop) => sum + (wordCount(stop.narration) / NARRATION_WPM) * 60,
    0,
  )
  return {
    distanceKm: Math.round(distanceM / 100) / 10,
    distanceMi: Math.round(distanceM / 160.934) / 10,
    minutes: Math.round((walkingS + narrationS) / 60 / 5) * 5,
  }
}

export function formatWalkLength(stats) {
  if (stats.distanceKm === null) return null
  return `${stats.distanceKm} km (${stats.distanceMi} mi), about ${stats.minutes} minutes with narration`
}

/**
 * A short excerpt: whole sentences from the start of the first stop's
 * narration, up to roughly `maxChars`. Never cuts mid-word.
 */
export function storyExcerpt(tour, maxChars = 320) {
  const text = (tour.stops[0]?.narration ?? '').trim()
  if (text.length <= maxChars) return text
  const sentences = text.match(/[^.!?]+[.!?]+(?:["')\]]+)?\s*/g) ?? [text]
  let excerpt = ''
  for (const sentence of sentences) {
    if (excerpt.length > 0 && excerpt.length + sentence.length > maxChars) break
    excerpt += sentence
  }
  excerpt = excerpt.trim()
  if (excerpt.length <= maxChars) return excerpt
  const cut = excerpt.slice(0, maxChars)
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`
}

export function siteDescription(cityData) {
  const names = cityData.map(({ city }) => shortCityName(city))
  const list = `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `Free self-guided walking ghost tours in ${cityData.length} cities: ${list}. GPS route, walking directions and narration that starts when you reach each stop.`
}

/** "Salem Ghosts" -> "Salem"; "New Orleans French Quarter" stays as is. */
export function shortCityName(city) {
  return city.name.replace(/\s+Ghosts$/, '')
}

export function cityTitle(city) {
  return `${shortCityName(city)} ghost walk: free self-guided tour | ${SITE_NAME}`
}

export function cityDescription(city, tour, stats) {
  const parts = [city.description.replace(/\.?$/, '.')]
  const length = stats.distanceKm === null ? '' : `, ${stats.distanceKm} km`
  const time = stats.minutes === null ? '' : `, about ${stats.minutes} min`
  parts.push(`${tour.stops.length} stops${length}${time}. Free, no sign-up.`)
  return parts.join(' ')
}

/** All share/SEO tags for one page. */
export function renderHead({ title, description, path, imagePath, imageAlt }) {
  const url = absoluteUrl(path)
  const image = absoluteUrl(imagePath)
  const t = escapeHtml(title)
  const d = escapeHtml(description)
  const a = escapeHtml(imageAlt)
  return [
    `<title>${t}</title>`,
    `<meta name="description" content="${d}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:secure_url" content="${image}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="${SHARE_IMAGE_WIDTH}" />`,
    `<meta property="og:image:height" content="${SHARE_IMAGE_HEIGHT}" />`,
    `<meta property="og:image:alt" content="${a}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${image}" />`,
    `<meta name="twitter:image:alt" content="${a}" />`,
  ].join('\n    ')
}

export function startHead(cityData) {
  return renderHead({
    title: `${SITE_NAME}: free self-guided ghost walks in ${cityData.length} cities`,
    description: siteDescription(cityData),
    path: '/',
    imagePath: shareImagePath(null),
    imageAlt: `${SITE_NAME}: self-guided ghost walks in ${cityData.length} cities`,
  })
}

/** Static start-page content for `#root` (replaced by React on load). */
export function startRoot(cityData) {
  const items = cityData
    .map(({ city, tour, route }) => {
      const stats = walkStats(tour, route)
      const length = stats.distanceKm === null ? '' : `, ${stats.distanceKm} km`
      return `<li><a href="${cityPagePath(city.id)}">${escapeHtml(city.name)}</a>: ${tour.stops.length} stops${length}. ${escapeHtml(city.description)}</li>`
    })
    .join('\n        ')
  return `<main class="prerender">
      <h1>${SITE_NAME}: free self-guided ghost walks</h1>
      <p>Walk a haunted route at your own pace in ${cityData.length} cities. The app shows a GPS route and walking directions, and the narration for each stop starts when you get there. Documented history and local legend are always labelled separately. Free, no sign-up, no ads.</p>
      <h2>Choose a city</h2>
      <ul>
        ${items}
      </ul>
      <noscript><p>The map and narration need JavaScript. Each city page above lists its stops and route without it.</p></noscript>${siteCreditLine(cityData)}
    </main>`
}

function siteCreditLine(cityData) {
  const photo = SHARE_PHOTOS.site
  const data = cityData.find(({ city }) => city.id === photo.city)
  const image = data ? findTourImage(data.tour, photo.src) : null
  if (!image) return ''
  return `\n      <p class="prerender-credit">Share image photo: ${escapeHtml(image.credit)}, ${escapeHtml(image.license)} (<a href="${escapeHtml(image.sourceUrl)}">source</a>).</p>`
}

export function cityHead({ city, tour, route }) {
  const stats = walkStats(tour, route)
  return renderHead({
    title: cityTitle(city),
    description: cityDescription(city, tour, stats),
    path: cityPagePath(city.id),
    imagePath: shareImagePath(city.id),
    imageAlt: `${city.name}: ${tour.stops.length}-stop self-guided ghost walk`,
  })
}

/** `credit` is the share photo's tour image entry (see SHARE_PHOTOS), or null. */
export function cityRoot({ city, tour, route }, credit = null) {
  const stats = walkStats(tour, route)
  const walk = formatWalkLength(stats)
  const stops = tour.stops
    .map(
      (stop) =>
        `<li><strong>${escapeHtml(stop.name)}</strong>${stop.address ? `, ${escapeHtml(stop.address)}` : ''}</li>`,
    )
    .join('\n        ')
  const excerpt = storyExcerpt(tour)
  const creditLine = credit
    ? `\n      <p class="prerender-credit">Share image photo: ${escapeHtml(credit.credit)}, ${escapeHtml(credit.license)} (<a href="${escapeHtml(credit.sourceUrl)}">source</a>). Route © OpenStreetMap contributors.</p>`
    : `\n      <p class="prerender-credit">Route © OpenStreetMap contributors.</p>`
  return `<main class="prerender">
      <p><a href="/">${SITE_NAME}</a> › ${escapeHtml(shortCityName(city))}</p>
      <h1>${escapeHtml(shortCityName(city))}: self-guided ghost walk</h1>
      <p>${escapeHtml(city.description)}</p>
      <ul>
        <li>${tour.stops.length} stops</li>${walk ? `\n        <li>Walk length: ${escapeHtml(walk)}</li>` : ''}
        <li>Free, no sign-up. GPS route, walking directions and narration at each stop.</li>
      </ul>
      <p><a href="/?city=${encodeURIComponent(city.id)}">Start the ${escapeHtml(shortCityName(city))} tour</a></p>
      <h2>From the first stop: ${escapeHtml(tour.stops[0]?.name ?? '')}</h2>
      <blockquote><p>${escapeHtml(excerpt)}</p></blockquote>
      <h2>Stops on this walk</h2>
      <ol>
        ${stops}
      </ol>${creditLine}
      <noscript><p>The map and narration need JavaScript.</p></noscript>
    </main>`
}

/**
 * FAT-217: the site-wide "not found" page, written to dist/404.html. Once that
 * file exists, Cloudflare Pages answers every URL with no matching file (for
 * example /tours/nowhere-city/) with this page and a real 404 status, instead
 * of the start page with 200. It is noindex and has no canonical URL.
 */
export const NOT_FOUND_PATH = '/404.html'

export function notFoundHead() {
  return [
    `<title>Page not found | ${SITE_NAME}</title>`,
    `<meta name="robots" content="noindex" />`,
    `<meta name="description" content="There is no ${SITE_NAME} page or city tour at this address." />`,
  ].join('\n    ')
}

export function notFoundRoot(cityData) {
  const items = cityData
    .map(
      ({ city }) =>
        `<li><a href="${cityPagePath(city.id)}">${escapeHtml(city.name)}</a></li>`,
    )
    .join('\n        ')
  return `<main class="prerender">
      <p><a href="/">${SITE_NAME}</a></p>
      <h1>Page not found</h1>
      <p>There is no page or city tour at this address. The link may be mistyped, or the page may have moved.</p>
      <h2>Choose a city</h2>
      <ul>
        ${items}
      </ul>
      <p><a href="/">Go to the start page</a></p>
    </main>`
}

/**
 * The 404 page is static: drop the app's module script and preloads so React
 * does not boot and replace the "not found" text with the start screen. The
 * stylesheet and CSP meta stay.
 */
export function stripAppScripts(html) {
  return html
    .replace(/[ \t]*<script\b[^>]*>[\s\S]*?<\/script>\n?/g, '')
    .replace(/[ \t]*<link rel="modulepreload"[^>]*>\n?/g, '')
}

/** Fill the two placeholders in a built index.html. */
export function fillTemplate(template, head, root) {
  if (!template.includes(HEAD_PLACEHOLDER) || !template.includes(ROOT_PLACEHOLDER)) {
    throw new Error('index.html is missing the seo:head / seo:root placeholders')
  }
  return template.replace(HEAD_PLACEHOLDER, head).replace(ROOT_PLACEHOLDER, root)
}

export function buildSitemap(cityData, lastmod) {
  const urls = ['/', ...cityData.map(({ city }) => cityPagePath(city.id))]
  const entries = urls
    .map(
      (path) =>
        `  <url>\n    <loc>${absoluteUrl(path)}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n  </url>`,
    )
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`
}

/**
 * Share images built from existing, freely licensed tour photos (see
 * scripts/generate-share-images.mjs). Paths are relative to the city's tour
 * folder; credit and licence are read from that photo's entry in tour.json.
 * Cities without tour photos get a route-map card instead.
 */
export const SHARE_PHOTOS = {
  site: { city: 'new-orleans-fq', src: 'images/napoleon-house-1.jpg' },
  'new-orleans-fq': { city: 'new-orleans-fq', src: 'images/lalaurie-mansion-2.jpg' },
}

export function findTourImage(tour, src) {
  for (const stop of tour.stops) {
    for (const image of stop.images ?? []) {
      if (image.src === src) return image
    }
  }
  return null
}

/** Credit for a city's share photo, or null if it uses the route card. */
export function sharePhotoCredit(cityId, tour) {
  const photo = SHARE_PHOTOS[cityId]
  if (!photo) return null
  const image = findTourImage(tour, photo.src)
  if (!image) throw new Error(`Share photo ${photo.src} is not an image in ${cityId}`)
  return image
}
