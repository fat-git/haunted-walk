import { describe, expect, it } from 'vitest'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { listLiveCityIds, parseArguments, run } from './compute-routes.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
// New Orleans is the old hard-coded default; the regression is a stale route
// in any *other* city slipping through, so the fixture pairs it with one.
const CITIES = ['new-orleans-fq', 'salem-ma']

/** A minimal repo copy: registry, tour + route for each city, and its OSM snapshot. */
function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'haunted-walk-routes-'))
  for (const id of CITIES) {
    const cityDir = join(root, 'public', 'tours', id)
    mkdirSync(cityDir, { recursive: true })
    for (const file of ['tour.json', 'route.geojson']) {
      cpSync(join(ROOT, 'public', 'tours', id, file), join(cityDir, file))
    }
    mkdirSync(join(root, 'data', 'osm'), { recursive: true })
    cpSync(
      join(ROOT, 'data', 'osm', `${id}.json`),
      join(root, 'data', 'osm', `${id}.json`),
    )
  }
  writeFileSync(
    join(root, 'public', 'tours', 'index.json'),
    JSON.stringify({
      schemaVersion: 1,
      cities: CITIES.map((id) => ({ id })),
      offline: ['savannah-ga'],
    }),
  )
  return root
}

function makeStale(root, cityId) {
  const path = join(root, 'public', 'tours', cityId, 'route.geojson')
  const route = JSON.parse(readFileSync(path, 'utf8'))
  // A hand edit: nudge the first coordinate of the first line.
  const line = route.features.find((feature) => feature.geometry?.type === 'LineString')
  line.geometry.coordinates[0][0] += 0.001
  writeFileSync(path, JSON.stringify(route, null, 2) + '\n')
}

async function runIn(root, argv) {
  const out = []
  const err = []
  const code = await run(argv, {
    root,
    log: (line) => out.push(line),
    error: (line) => err.push(line),
  })
  return { code, out, err }
}

describe('compute-routes --check', () => {
  it('checks every live city when no city is given', async () => {
    const { code, out } = await runIn(fixtureRoot(), ['--check'])
    expect(code).toBe(0)
    for (const id of CITIES) {
      expect(out.some((line) => line.includes(`(${id})`))).toBe(true)
    }
    expect(out.at(-1)).toContain('all 2 live cities OK')
  })

  it('fails when a non-New-Orleans city has a stale route', async () => {
    const root = fixtureRoot()
    makeStale(root, 'salem-ma')
    const { code, out, err } = await runIn(root, ['--check'])
    expect(code).toBe(1)
    expect(
      err.some((line) =>
        line.includes('public/tours/salem-ma/route.geojson: does not match'),
      ),
    ).toBe(true)
    // New Orleans is still checked and still passes.
    expect(out.some((line) => line.includes('(new-orleans-fq)'))).toBe(true)
    expect(err.at(-1)).toContain('1 of 2 cities failed (salem-ma)')
  })

  it('still checks a single city when one is given', async () => {
    const root = fixtureRoot()
    makeStale(root, 'salem-ma')
    expect((await runIn(root, ['--check', 'new-orleans-fq'])).code).toBe(0)
    const salem = await runIn(root, ['--check', 'salem-ma'])
    expect(salem.code).toBe(1)
    expect(salem.out).toEqual([])
  })

  it('without --check, recomputes every live city and fixes a stale route', async () => {
    const root = fixtureRoot()
    makeStale(root, 'salem-ma')
    expect((await runIn(root, [])).code).toBe(0)
    expect((await runIn(root, ['--check'])).code).toBe(0)
    expect(
      readFileSync(join(root, 'public', 'tours', 'salem-ma', 'route.geojson'), 'utf8'),
    ).toBe(
      readFileSync(join(ROOT, 'public', 'tours', 'salem-ma', 'route.geojson'), 'utf8'),
    )
  })

  it('fails when a live city has no route file', async () => {
    const root = fixtureRoot()
    writeFileSync(
      join(root, 'public', 'tours', 'index.json'),
      JSON.stringify({
        schemaVersion: 1,
        cities: [...CITIES, 'ghost-town'].map((id) => ({ id })),
      }),
    )
    const { code, err } = await runIn(root, ['--check'])
    expect(code).toBe(1)
    expect(
      err.some((line) =>
        line.includes('public/tours/ghost-town/tour.json: file not found'),
      ),
    ).toBe(true)
  })
})

describe('compute-routes arguments and registry', () => {
  it('rejects a city id that could escape the tours directory', () => {
    expect(parseArguments(['--check', '../etc']).error).toMatch(/Invalid city id/)
  })

  it('rejects unknown options and extra arguments', () => {
    expect(parseArguments(['--force']).error).toMatch(/Unknown option/)
    expect(parseArguments(['a', 'b']).error).toMatch(/Unexpected argument/)
  })

  it('lists exactly the live cities of the real registry, not the offline ones', () => {
    const registry = JSON.parse(
      readFileSync(join(ROOT, 'public', 'tours', 'index.json'), 'utf8'),
    )
    const { cityIds, errors } = listLiveCityIds(ROOT)
    expect(errors).toEqual([])
    expect(cityIds).toEqual(registry.cities.map((city) => city.id))
    for (const id of registry.offline ?? []) expect(cityIds).not.toContain(id)
  })
})
