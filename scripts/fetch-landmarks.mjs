#!/usr/bin/env node
/**
 * Refresh a city's committed OSM landmark snapshot (FAT-245).
 *
 * `data/osm/landmarks/<city>.json` maps every stop id to the OpenStreetMap
 * element that IS the named landmark (`"osm": "way/123"`). A person chooses
 * that element by hand and a reviewer checks it; this script only downloads
 * the chosen elements' geometry from the Overpass API and stores it next to
 * the mapping, so `npm run validate:tours` can measure stop distances offline.
 *
 * Usage:
 *   node scripts/fetch-landmarks.mjs <city-id> [path/to/landmarks.json]
 *
 * This is the only part of the landmark check that touches the network, and it
 * runs by hand, never in the build. Like the routing snapshot, refresh it only
 * deliberately and review the diff.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseOsmRef } from './landmarks.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter'

async function main() {
  const [cityId, pathArgument] = process.argv.slice(2)
  if (!cityId) {
    console.error('Usage: node scripts/fetch-landmarks.mjs <city-id> [landmarks.json]')
    process.exitCode = 1
    return
  }
  const path = pathArgument ?? join(ROOT, 'data', 'osm', 'landmarks', `${cityId}.json`)
  const doc = JSON.parse(readFileSync(path, 'utf8'))

  const refs = new Set()
  for (const [stopId, entry] of Object.entries(doc.stops ?? {})) {
    if (entry.osm === null) continue
    const ref = parseOsmRef(entry.osm)
    if (!ref) {
      console.error(`${path}: stops.${stopId}.osm "${entry.osm}" is not type/id`)
      process.exitCode = 1
      return
    }
    refs.add(`${ref.type}(${ref.id});`)
  }

  const query = `[out:json][timeout:90];(${[...refs].sort().join('')});out body geom;`
  const response = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'haunted-walk-landmark-snapshot/1.0',
    },
    body: new URLSearchParams({ data: query }),
  })
  if (!response.ok) {
    console.error(`Overpass returned HTTP ${response.status}`)
    process.exitCode = 1
    return
  }
  const result = await response.json()
  const elements = [...result.elements].sort((a, b) =>
    `${a.type}/${a.id}`.localeCompare(`${b.type}/${b.id}`),
  )
  const found = new Set(elements.map((element) => `${element.type}(${element.id});`))
  const missing = [...refs].filter((ref) => !found.has(ref))
  if (missing.length > 0) {
    console.error(`Overpass did not return: ${missing.join(' ')}`)
    process.exitCode = 1
    return
  }

  const next = {
    ...doc,
    osm3s: result.osm3s,
    elements,
  }
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`${path}: ${elements.length} landmark element(s) written`)
}

await main()
