#!/usr/bin/env node
/**
 * Build-time tour data validator. Runs before `tsc` and `vite build`, so a
 * malformed, uncited, or incomplete stop cannot ship.
 *
 * Rules live in `tour-schema.mjs`; this file only reads the city registry, the
 * tour files it points at, and each city's committed route.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateCityRegistry, validateRoute, validateTour } from './tour-schema.mjs'
import { walkStats } from './seo-pages.mjs'
import { validateCityAudio } from './narration-audio.mjs'
import { validateLandmarks } from './landmarks.mjs'
import { validateTourContent } from './content-checks.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TOURS_DIR = join(ROOT, 'public', 'tours')
const REGISTRY_PATH = join(TOURS_DIR, 'index.json')
const LIVE_CITIES_PATH = join(ROOT, 'docs', 'live-cities.json')
const OFFLINE_ARCHIVE_DIR = join(ROOT, 'archive', 'offline-tours')
const LANDMARKS_DIR = join(ROOT, 'data', 'osm', 'landmarks')

// 150 KB, matching the stop-image data contract.
const MAX_IMAGE_SIZE_BYTES = 150 * 1024
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp']

function readJson(path, label, errors) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    errors.push(`${label}: cannot read valid JSON (${reason})`)
    return undefined
  }
}

function prefix(errors, label) {
  return errors.map((error) => `${label}: ${error}`)
}

/**
 * Filesystem checks for a stop's optional images. The data rules (alt, credit,
 * license, sourceUrl) live in tour-schema.mjs; this checks what the build can
 * only know by reading the tour folder: the referenced file exists, is a real
 * file, has an allowed extension, and is under the size cap. The width check is
 * intentionally skipped: reading image dimensions needs a new dependency.
 */
export function validateStopImages(stop, cityDir, errors) {
  const images = stop.images
  if (!Array.isArray(images) || images.length === 0) return

  images.forEach((image, index) => {
    const imagePath = `images[${index}]`
    if (!image || typeof image.src !== 'string' || image.src.length === 0) return
    // Reject absolute or traversing paths so an image can never resolve outside
    // the tour folder.
    if (image.src.startsWith('/') || image.src.includes('..')) {
      errors.push(
        `${imagePath}: "${image.src}" must be a relative path inside the tour folder`,
      )
      return
    }
    const filePath = join(cityDir, image.src)
    if (!existsSync(filePath)) {
      errors.push(
        `${imagePath}: referenced image "${image.src}" does not exist in the tour folder`,
      )
      return
    }
    let stat
    try {
      stat = statSync(filePath)
    } catch {
      errors.push(`${imagePath}: cannot stat image "${image.src}"`)
      return
    }
    if (!stat.isFile()) {
      errors.push(`${imagePath}: "${image.src}" is not a file`)
      return
    }
    const extension = extname(image.src).toLowerCase()
    if (!IMAGE_EXTENSIONS.includes(extension)) {
      errors.push(
        `${imagePath}: "${image.src}" must use one of ${IMAGE_EXTENSIONS.join(', ')}`,
      )
    }
    if (stat.size > MAX_IMAGE_SIZE_BYTES) {
      errors.push(
        `${imagePath}: "${image.src}" is ${Math.round(stat.size / 1024)} KB, over the ${Math.round(MAX_IMAGE_SIZE_BYTES / 1024)} KB limit`,
      )
    }
  })
}

/**
 * Start-screen city card (FAT-214): the photo file exists (same rules as stop
 * images) and the stop count, distance and minutes match what the tour and
 * committed route say, so a card can never advertise a stale walk.
 */
export function checkCityCard(city, cityDir, tour, route, errors) {
  const card = city?.card
  if (!card || typeof card !== 'object') return
  const label = `public/tours/index.json: cities "${city.id}".card`
  const imageErrors = []
  if (card.image) validateStopImages({ images: [card.image] }, cityDir, imageErrors)
  errors.push(
    ...imageErrors.map((error) => `${label}.${error.replace('images[0]', 'image')}`),
  )

  if (!tour || !Array.isArray(tour.stops)) return
  const stats = walkStats(tour, route)
  const expected = {
    stops: tour.stops.length,
    distanceKm: stats.distanceKm,
    distanceMi: stats.distanceMi,
    minutes: stats.minutes,
  }
  for (const [key, value] of Object.entries(expected)) {
    if (value !== null && card[key] !== value) {
      errors.push(
        `${label}.${key}: is ${JSON.stringify(card[key])} but the tour and route give ${value}`,
      )
    }
  }
}

/**
 * FAT-282: a city may only be live if the owner approved putting it online
 * (recorded in docs/live-cities.json), and never while its old copy is still in
 * archive/offline-tours/. PRs #99-#101 copied three offline tours back from the
 * archive and relisted them without approval; both rules would have failed
 * that build.
 */
export function checkLiveCityApprovals(liveIds, approvedIds, archivedIds) {
  const errors = []
  const approved = new Set(approvedIds)
  const archived = new Set(archivedIds)
  for (const id of liveIds) {
    if (!approved.has(id)) {
      errors.push(
        `public/tours/index.json: "${id}" is live but has no owner approval in docs/live-cities.json. ` +
          "Putting a city online (or back online) needs the owner's approval; only the Chief of Staff records it.",
      )
    }
    if (archived.has(id)) {
      errors.push(
        `public/tours/index.json: "${id}" is live but archive/offline-tours/${id}/ still exists. ` +
          'An offline tour is rebuilt, not copied back; delete the archive folder as part of the approved relaunch.',
      )
    }
  }
  return errors
}

function listDirectories(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

/**
 * FAT-245 checks that need more than one stop or an external snapshot: stop
 * distance from the named OSM landmark, repeated filler sentences, and
 * duplicate addresses. Returns `{ errors, notices }` with file-prefixed
 * messages.
 */
export function checkTourQuality(tour, landmarks, { tourLabel, landmarksLabel }) {
  const landmarkResult = validateLandmarks(tour, landmarks, landmarksLabel)
  return {
    errors: [...landmarkResult.errors, ...prefix(validateTourContent(tour), tourLabel)],
    notices: landmarkResult.notices.map((notice) => `${landmarksLabel}: ${notice}`),
  }
}

function main() {
  const errors = []
  const notices = []
  const summary = []

  const registry = readJson(REGISTRY_PATH, 'public/tours/index.json', errors)
  const cities = Array.isArray(registry?.cities) ? registry.cities : []

  if (registry !== undefined) {
    errors.push(...prefix(validateCityRegistry(registry), 'public/tours/index.json'))
  }

  const registeredCityIds = new Set(
    cities.filter((city) => typeof city?.id === 'string').map((city) => city.id),
  )

  const liveCities = readJson(LIVE_CITIES_PATH, 'docs/live-cities.json', errors)
  errors.push(
    ...checkLiveCityApprovals(
      [...registeredCityIds],
      Object.keys(liveCities?.cities ?? {}),
      listDirectories(OFFLINE_ARCHIVE_DIR),
    ),
  )

  if (existsSync(TOURS_DIR)) {
    const cityDirectories = readdirSync(TOURS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)

    for (const directory of cityDirectories) {
      if (!registeredCityIds.has(directory)) {
        errors.push(
          `public/tours/${directory}: directory exists but has no line in public/tours/index.json`,
        )
      }
    }
  }

  for (const city of cities) {
    if (typeof city?.id !== 'string') continue

    const cityDir = join(TOURS_DIR, city.id)
    const tourLabel = `public/tours/${city.id}/tour.json`
    const routeLabel = `public/tours/${city.id}/route.geojson`

    if (!existsSync(cityDir)) {
      errors.push(`${tourLabel}: city directory does not exist`)
      continue
    }

    const tour = readJson(join(cityDir, 'tour.json'), tourLabel, errors)
    if (tour !== undefined) {
      errors.push(
        ...prefix(
          validateTour(tour, {
            expectedCityId: city.id,
            expectedTourId: city.defaultTour,
          }),
          tourLabel,
        ),
      )
      if (Array.isArray(tour.stops)) {
        tour.stops.forEach((stop) => {
          validateStopImages(stop, cityDir, errors)
        })
      }
      // FAT-227: pre-recorded narration must match the current text.
      errors.push(...validateCityAudio(city.id, cityDir, tour))

      const landmarksLabel = `data/osm/landmarks/${city.id}.json`
      const landmarksPath = join(LANDMARKS_DIR, `${city.id}.json`)
      const landmarks = existsSync(landmarksPath)
        ? readJson(landmarksPath, landmarksLabel, errors)
        : undefined
      const quality = checkTourQuality(tour, landmarks, { tourLabel, landmarksLabel })
      errors.push(...quality.errors)
      notices.push(...quality.notices)
    }

    const route = readJson(join(cityDir, 'route.geojson'), routeLabel, errors)
    if (route !== undefined) {
      errors.push(...prefix(validateRoute(route, { cityId: city.id, tour }), routeLabel))
    }

    checkCityCard(city, cityDir, tour, route, errors)

    if (tour !== undefined && Array.isArray(tour.stops)) {
      summary.push(`${city.id}: ${tour.stops.length} stops`)
    }
  }

  if (errors.length > 0) {
    console.error(`Tour data validation failed with ${errors.length} problem(s):`)
    for (const error of errors) {
      console.error(`  - ${error}`)
    }
    console.error('\nFix the data or run `npm run validate:tours` for the same check.')
    process.exitCode = 1
    return
  }

  console.log(
    `Tour data OK: ${cities.length} ${cities.length === 1 ? 'city' : 'cities'} (${summary.join(', ')})`,
  )
  if (notices.length > 0) {
    console.log(`Reviewed landmark exceptions (${notices.length}):`)
    for (const notice of notices) console.log(`  - ${notice}`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
