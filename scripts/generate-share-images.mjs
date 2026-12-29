#!/usr/bin/env node
/**
 * Generate the 1200x630 link-preview images in public/og/ (FAT-213).
 *
 *  - public/og/site.jpg: the site-wide card (all cities) with a public-domain
 *    tour photo.
 *  - public/og/<city-id>.jpg: one card per city. A city listed in
 *    SHARE_PHOTOS (scripts/seo-pages.mjs) uses that existing, freely licensed
 *    tour photo; every other city gets its committed walking route drawn as a
 *    map line (route data © OpenStreetMap contributors, credited on the card).
 *
 * The images are committed, not built in CI: rendering needs a headless
 * browser, which the build does not otherwise depend on. Re-run this after
 * adding a city or changing a route, then commit public/og/:
 *
 *   PLAYWRIGHT_MODULE=/path/to/node_modules/playwright \
 *     node scripts/generate-share-images.mjs
 *
 * (Any Playwright install with Chromium works; it is not a project dependency.)
 */

import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  SHARE_IMAGE_HEIGHT,
  SHARE_IMAGE_WIDTH,
  SHARE_PHOTOS,
  SITE_NAME,
  escapeHtml,
  findTourImage,
  loadCityData,
  shortCityName,
  walkStats,
} from './seo-pages.mjs'

const PUBLIC_DIR = 'public'
const OUT_DIR = join(PUBLIC_DIR, 'og')
const MAX_BYTES = 200 * 1024

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${SHARE_IMAGE_WIDTH}px; height: ${SHARE_IMAGE_HEIGHT}px; }
  body {
    background: radial-gradient(ellipse at 20% 0%, #1c1a24 0%, #0b0b0f 70%);
    color: #f2eee8;
    font-family: 'Liberation Serif', 'FreeSerif', Georgia, serif;
    display: flex; overflow: hidden;
  }
  .text { flex: 1; padding: 64px 64px 56px; display: flex; flex-direction: column; }
  .brand { color: #f0b45c; font-family: 'Liberation Sans', sans-serif; font-weight: 700;
    letter-spacing: 0.22em; font-size: 26px; text-transform: uppercase; }
  h1 { font-size: 76px; line-height: 1.02; margin-top: 28px; font-weight: 700; }
  .sub { font-size: 34px; color: #d8d2c8; margin-top: 22px; line-height: 1.25; }
  .facts { margin-top: auto; font-family: 'Liberation Sans', sans-serif; font-size: 28px;
    color: #f0b45c; }
  .foot { margin-top: 14px; font-family: 'Liberation Sans', sans-serif; font-size: 22px;
    color: #a8a29b; display: flex; justify-content: space-between; gap: 24px; }
  .art { width: 470px; height: 100%; position: relative; flex: none; }
  .art img { width: 100%; height: 100%; object-fit: cover; filter: sepia(0.35) contrast(1.05) brightness(0.85); }
  .art::after { content: ''; position: absolute; inset: 0;
    background: linear-gradient(90deg, #0b0b0f 0%, rgba(11,11,15,0) 35%); }
  .art svg { width: 100%; height: 100%; display: block; }
  .cities { columns: 2; column-gap: 32px; font-family: 'Liberation Sans', sans-serif;
    font-size: 25px; line-height: 1.5; color: #e6e0d6; margin-top: 26px; }
`

function photoDataUri(cityId, src) {
  const bytes = readFileSync(join(PUBLIC_DIR, 'tours', cityId, src))
  return `data:image/jpeg;base64,${bytes.toString('base64')}`
}

/** The committed route as an SVG polyline with stop dots, fit to the panel. */
function routeSvg({ tour, route }, width, height) {
  const lines = (route?.features ?? [])
    .filter((f) => f.geometry?.type === 'LineString')
    .map((f) => f.geometry.coordinates)
  const stops = tour.stops.map((s) => [s.lon, s.lat])
  const all = [...lines.flat(), ...stops]
  const midLat =
    (Math.min(...all.map((p) => p[1])) + Math.max(...all.map((p) => p[1]))) / 2
  const kx = Math.cos((midLat * Math.PI) / 180)
  const xs = all.map((p) => p[0] * kx)
  const ys = all.map((p) => -p[1])
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ]
  const pad = 60
  const scale = Math.min(
    (width - pad * 2) / (maxX - minX || 1),
    (height - pad * 2) / (maxY - minY || 1),
  )
  const offX = (width - (maxX - minX) * scale) / 2
  const offY = (height - (maxY - minY) * scale) / 2
  const project = ([lon, lat]) => [
    offX + (lon * kx - minX) * scale,
    offY + (-lat - minY) * scale,
  ]
  const paths = lines
    .map(
      (coords) =>
        `<polyline points="${coords
          .map(project)
          .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
          .join(' ')}" />`,
    )
    .join('')
  const dots = stops
    .map(project)
    .map(
      ([x, y], i) =>
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${i === 0 ? 13 : 9}" />`,
    )
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" fill="#101016" />
    <g fill="none" stroke="#f0b45c" stroke-opacity="0.25" stroke-width="18" stroke-linecap="round" stroke-linejoin="round">${paths}</g>
    <g fill="none" stroke="#f0b45c" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${paths}</g>
    <g fill="#f2eee8" stroke="#0b0b0f" stroke-width="3">${dots}</g>
  </svg>`
}

function factsLine(data) {
  const stats = walkStats(data.tour, data.route)
  const parts = [`${data.tour.stops.length} stops`]
  if (stats.distanceKm !== null) parts.push(`${stats.distanceKm} km`)
  if (stats.minutes !== null) parts.push(`about ${stats.minutes} min`)
  return parts.join(' · ')
}

function cityPage(data) {
  const photo = SHARE_PHOTOS[data.city.id]
  let art
  let credit
  if (photo) {
    const image = findTourImage(data.tour, photo.src)
    if (!image) throw new Error(`Share photo ${photo.src} missing from ${data.city.id}`)
    art = `<img src="${photoDataUri(photo.city, photo.src)}" alt="" />`
    credit = `Photo: ${escapeHtml(image.credit)}, ${escapeHtml(image.license)}`
  } else {
    art = routeSvg(data, 470, SHARE_IMAGE_HEIGHT)
    credit = 'Route © OpenStreetMap contributors'
  }
  return `<!doctype html><html><head><style>${BASE_CSS}</style></head><body>
    <div class="text">
      <div class="brand">${SITE_NAME}</div>
      <h1>${escapeHtml(shortCityName(data.city))}</h1>
      <div class="sub">Free self-guided ghost walk. GPS route and narration at every stop.</div>
      <div class="facts">${escapeHtml(factsLine(data))}</div>
      <div class="foot"><span>hauntedsidewalks.com</span><span>${credit}</span></div>
    </div>
    <div class="art">${art}</div>
  </body></html>`
}

/** "Historic Downtown Nashville" -> "Nashville", for the two-column site card. */
function compactName(city) {
  return shortCityName(city)
    .replace(/^(?:Historic )?(?:Downtown )?/, '')
    .replace(
      / (?:French Quarter|Loop|Borough|Barbary Coast|Old City|Common and the Freedom Trail)$/,
      '',
    )
}

function sitePage(cityData) {
  const photo = SHARE_PHOTOS.site
  const data = cityData.find(({ city }) => city.id === photo.city)
  const image = data && findTourImage(data.tour, photo.src)
  if (!image) throw new Error(`Site share photo ${photo.src} not found`)
  const names = cityData
    .map(({ city }) => `<div>${escapeHtml(compactName(city))}</div>`)
    .join('')
  return `<!doctype html><html><head><style>${BASE_CSS}
    h1 { font-size: 64px; }
    .cities { font-size: 28px; }
    .foot { margin-top: auto; font-size: 20px; }
  </style></head><body>
    <div class="text">
      <div class="brand">${SITE_NAME}</div>
      <h1>Free self-guided ghost walks</h1>
      <div class="cities">${names}</div>
      <div class="foot"><span>hauntedsidewalks.com</span><span>Photo: ${escapeHtml(image.credit)}, ${escapeHtml(image.license)}</span></div>
    </div>
    <div class="art"><img src="${photoDataUri(photo.city, photo.src)}" alt="" /></div>
  </body></html>`
}

async function main() {
  const modulePath = process.env.PLAYWRIGHT_MODULE ?? 'playwright'
  const playwright = await import(modulePath)
  const chromium = playwright.chromium ?? playwright.default.chromium
  const cityData = loadCityData(PUBLIC_DIR)
  mkdirSync(OUT_DIR, { recursive: true })
  const browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: SHARE_IMAGE_WIDTH, height: SHARE_IMAGE_HEIGHT },
  })
  const jobs = [
    ['site', sitePage(cityData)],
    ...cityData.map((data) => [data.city.id, cityPage(data)]),
  ]
  for (const [name, html] of jobs) {
    await page.setContent(html, { waitUntil: 'load' })
    const file = join(OUT_DIR, `${name}.jpg`)
    await page.screenshot({ path: file, type: 'jpeg', quality: 82 })
    const size = statSync(file).size
    if (size > MAX_BYTES) throw new Error(`${file} is ${size} bytes (> ${MAX_BYTES})`)
    console.log(`${file} ${Math.round(size / 1024)} KB`)
  }
  await browser.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
