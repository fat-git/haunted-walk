#!/usr/bin/env node
/**
 * Build-time walking-route computation.
 *
 * Routes each tour leg over public walkable ways from a committed OSM way
 * snapshot (`data/osm/<city>.json`), then writes `public/tours/<city>/route.geojson`.
 * The committed output is the runtime truth: the app never routes live, and a
 * clean offline rebuild reproduces the same bytes (`--check` proves it).
 *
 * Usage:
 *   node scripts/compute-routes.mjs [--check] [city-id]
 *
 * With no city id, every live city in `public/tours/index.json` (`cities[]`) is
 * processed; cities listed under `offline` are skipped because they have no
 * tour directory. With a city id, only that city is processed.
 *
 * No network access, no API key — the snapshot is committed to the repo.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { format } from 'prettier'
import { buildRouteDocument, buildWalkGraph, computeTourRoute } from './route-graph.mjs'

const DEFAULT_ROOT = fileURLToPath(new URL('..', import.meta.url))
// Same id rule as the tour schema; also keeps a CLI argument from escaping
// `public/tours/` or `data/osm/` (e.g. `../`).
const CITY_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function parseArguments(argv) {
  const options = { check: false, cityId: null }
  for (const argument of argv) {
    if (argument === '--check') {
      options.check = true
    } else if (argument.startsWith('--')) {
      return { error: `Unknown option: ${argument}` }
    } else if (options.cityId === null) {
      if (!CITY_ID_PATTERN.test(argument)) {
        return {
          error: `Invalid city id: ${argument} (expected lowercase letters, digits and hyphens)`,
        }
      }
      options.cityId = argument
    } else {
      return { error: `Unexpected argument: ${argument}` }
    }
  }
  return options
}

function readJson(path, label, errors) {
  if (!existsSync(path)) {
    errors.push(`${label}: file not found`)
    return null
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    errors.push(`${label}: cannot read valid JSON (${error.message})`)
    return null
  }
}

/**
 * Ids of every live city in `public/tours/index.json`, in registry order.
 * Returns `{ cityIds, errors }`; a non-empty `errors` means the registry is unusable.
 */
export function listLiveCityIds(root = DEFAULT_ROOT) {
  const errors = []
  const registry = readJson(
    join(root, 'public', 'tours', 'index.json'),
    'public/tours/index.json',
    errors,
  )
  if (!registry) return { cityIds: [], errors }
  if (!Array.isArray(registry.cities) || registry.cities.length === 0) {
    return {
      cityIds: [],
      errors: ['public/tours/index.json: "cities" must be a non-empty array'],
    }
  }
  const cityIds = []
  for (const city of registry.cities) {
    const id = city?.id
    if (typeof id !== 'string' || !CITY_ID_PATTERN.test(id)) {
      errors.push(`public/tours/index.json: invalid city id ${JSON.stringify(id)}`)
    } else {
      cityIds.push(id)
    }
  }
  return { cityIds, errors }
}

/**
 * Compute one city's route and either write it or, with `check`, compare it to
 * the committed file. Never throws for data problems: returns
 * `{ ok, errors, message }`, where `errors` are human-readable lines.
 */
export async function processCity(cityId, { check = false, root = DEFAULT_ROOT } = {}) {
  const errors = []
  if (!CITY_ID_PATTERN.test(cityId)) {
    return { ok: false, errors: [`Invalid city id: ${cityId}`] }
  }
  const cityDir = join(root, 'public', 'tours', cityId)
  const routePath = join(cityDir, 'route.geojson')

  const tour = readJson(
    join(cityDir, 'tour.json'),
    `public/tours/${cityId}/tour.json`,
    errors,
  )
  const snapshot = readJson(
    join(root, 'data', 'osm', `${cityId}.json`),
    `data/osm/${cityId}.json`,
    errors,
  )
  if (!tour || !snapshot) return { ok: false, errors }

  if (!Array.isArray(tour.stops) || tour.stops.length < 2) {
    return {
      ok: false,
      errors: [`public/tours/${cityId}/tour.json: needs at least 2 stops to route`],
    }
  }
  const baseTimestamp = snapshot.osm3s?.timestamp_osm_base
  if (typeof baseTimestamp !== 'string') {
    return {
      ok: false,
      errors: [`data/osm/${cityId}.json: missing osm3s.timestamp_osm_base`],
    }
  }

  const graph = buildWalkGraph(snapshot.elements ?? [])
  const { legs, unroutableLegs, snapFailures, connectorFailures } = computeTourRoute(
    graph,
    tour.stops,
  )

  const failures = [...snapFailures, ...connectorFailures, ...unroutableLegs]
  if (failures.length > 0 || legs.length !== tour.stops.length - 1) {
    return {
      ok: false,
      errors: [
        ...failures.map((failure) => `  ! ${failure}`),
        `Routing failed for public/tours/${cityId}/tour.json: ${failures.length} of ${tour.stops.length - 1} legs cannot be routed on public walkable ways. Fix the stop order or viewpoint — never route through private property.`,
      ],
    }
  }

  const route = buildRouteDocument({ city: cityId, tour, legs, baseTimestamp })
  // Format with the repo's own prettier so the committed bytes are stable
  // across environments and pass `npm run format:check` untouched.
  const output = await format(JSON.stringify(route), {
    filepath: 'route.geojson',
    parser: 'json',
  })

  if (check) {
    if (!existsSync(routePath)) {
      return {
        ok: false,
        errors: [
          `public/tours/${cityId}/route.geojson: missing — run \`npm run routes:compute -- ${cityId}\` to generate it`,
        ],
      }
    }
    if (readFileSync(routePath, 'utf8') !== output) {
      return {
        ok: false,
        errors: [
          `public/tours/${cityId}/route.geojson: does not match a fresh computation over the committed snapshot. Run \`npm run routes:compute -- ${cityId}\` and commit the result.`,
        ],
      }
    }
    return {
      ok: true,
      errors: [],
      message: `Route check OK: ${legs.length} legs over public walkable ways (${cityId})`,
    }
  }

  writeFileSync(routePath, output)
  const totalM = legs.reduce((sum, leg) => sum + leg.distanceM, 0)
  return {
    ok: true,
    errors: [],
    message: `Route written: public/tours/${cityId}/route.geojson (${legs.length} legs, ${totalM} m total, status "computed")`,
  }
}

/**
 * Run the CLI against `root`. Every city is processed even after a failure, so
 * one run reports every stale route. Returns the process exit code.
 */
export async function run(
  argv,
  { root = DEFAULT_ROOT, log = console.log, error = console.error } = {},
) {
  const options = parseArguments(argv)
  if (options.error) {
    error(options.error)
    return 1
  }

  let cityIds
  if (options.cityId !== null) {
    cityIds = [options.cityId]
  } else {
    const listed = listLiveCityIds(root)
    if (listed.errors.length > 0) {
      for (const line of listed.errors) error(line)
      return 1
    }
    cityIds = listed.cityIds
  }

  const failed = []
  for (const cityId of cityIds) {
    const result = await processCity(cityId, { check: options.check, root })
    for (const line of result.errors) error(line)
    if (result.ok) {
      log(result.message)
    } else {
      failed.push(cityId)
    }
  }

  if (cityIds.length > 1) {
    const verb = options.check ? 'checked' : 'computed'
    if (failed.length > 0) {
      error(
        `Routes ${verb}: ${failed.length} of ${cityIds.length} cities failed (${failed.join(', ')})`,
      )
    } else {
      log(`Routes ${verb}: all ${cityIds.length} live cities OK`)
    }
  }
  return failed.length > 0 ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2))
}
