/**
 * FAT-245: each new validator check fails on the bad tours that reached the
 * live site, and passes on every live city.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateLandmarks } from './landmarks.mjs'
import { findDuplicateAddresses, findRepeatedSentences } from './content-checks.mjs'
import { checkTourQuality } from './validate-tours.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FIXTURES = join(ROOT, 'scripts', '__fixtures__', 'bad-tours')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const fixture = (city, file) => readJson(join(FIXTURES, city, file))

describe('bad Salem and Charleston data (fixture) fails every new check', () => {
  it('landmark distance: the Witch House stop is ~1.6 km from the Witch House', () => {
    const { errors } = validateLandmarks(
      fixture('salem-ma', 'tour.json'),
      fixture('salem-ma', 'landmarks.json'),
      'salem',
    )
    const witch = errors.find((error) => error.includes('stops.witch-house-outside:'))
    expect(witch).toMatch(/marker is 15\d\d m/)
    expect(witch).toContain('"The Witch House"')
    expect(errors.some((error) => error.includes('stops.salem-common:'))).toBe(true)
  })

  it('landmark distance: Rainbow Row is ~3.3 km off, Dock Street Theatre ~560 m', () => {
    const { errors } = validateLandmarks(
      fixture('charleston-sc', 'tour.json'),
      fixture('charleston-sc', 'landmarks.json'),
      'charleston',
    )
    expect(errors.find((error) => error.includes('stops.rainbow-row:'))).toMatch(
      /marker is 33\d\d m/,
    )
    expect(errors.find((error) => error.includes('stops.dock-street-theatre:'))).toMatch(
      /marker is 5[5-6]\d m/,
    )
    // Every one of the nine stops is out of place.
    expect(errors.filter((error) => error.includes('the limit is 60 m'))).toHaveLength(9)
  })

  it('landmark identity: Old Burying Point and Charter Street Cemetery are one place', () => {
    const { errors } = validateLandmarks(
      fixture('salem-ma', 'tour.json'),
      fixture('salem-ma', 'landmarks.json'),
      'salem',
    )
    expect(
      errors.some(
        (error) =>
          error.includes('stops.charter-street-cemetery:') &&
          error.includes('same landmark') &&
          error.includes('"old-burying-point-cemetery"'),
      ),
    ).toBe(true)
  })

  it('landmark coverage: a stop with no identified landmark fails', () => {
    const { errors } = validateLandmarks(
      fixture('salem-ma', 'tour.json'),
      fixture('salem-ma', 'landmarks.json'),
      'salem',
    )
    expect(
      errors.some((error) => error.includes('stops.old-salem-jail: no landmark entry')),
    ).toBe(true)
  })

  it('repeated sentences: the filler line in all 9 Salem and all 9 Charleston stops', () => {
    for (const city of ['salem-ma', 'charleston-sc']) {
      const errors = findRepeatedSentences(fixture(city, 'tour.json'))
      expect(
        errors.some(
          (error) =>
            error.includes('The documented history here is clear and well sourced') &&
            error.includes('repeated in 9 stops'),
        ),
      ).toBe(true)
    }
  })

  it('duplicate addresses: Savannah gave the Sorrel-Weed House the Andrew Low House address', () => {
    // Neither the Salem nor the Charleston file repeats an address; the
    // Savannah copy is the real case the task describes.
    expect(findDuplicateAddresses(fixture('salem-ma', 'tour.json'))).toEqual([])
    expect(findDuplicateAddresses(fixture('charleston-sc', 'tour.json'))).toEqual([])
    const errors = findDuplicateAddresses(fixture('savannah-ga', 'tour.json'))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('329 Abercorn St')
    expect(errors[0]).toContain('"sorrel-weed-house"')
  })
})

describe('every live city passes every new check', () => {
  const registry = readJson(join(ROOT, 'public', 'tours', 'index.json'))

  it('has live cities to check', () => {
    expect(registry.cities.length).toBeGreaterThan(0)
  })

  for (const city of registry.cities) {
    it(`${city.id}: landmarks, repeated sentences and addresses`, () => {
      const tour = readJson(join(ROOT, 'public', 'tours', city.id, 'tour.json'))
      const landmarksPath = join(ROOT, 'data', 'osm', 'landmarks', `${city.id}.json`)
      expect(existsSync(landmarksPath)).toBe(true)
      const { errors } = checkTourQuality(tour, readJson(landmarksPath), {
        tourLabel: `public/tours/${city.id}/tour.json`,
        landmarksLabel: `data/osm/landmarks/${city.id}.json`,
      })
      expect(errors).toEqual([])
    })
  }
})
