import { describe, expect, it } from 'vitest'
import { distanceToElementM, parseOsmRef, validateLandmarks } from './landmarks.mjs'

// A ~22 m x ~22 m square building near 42.52, -70.89.
const square = {
  type: 'way',
  id: 1,
  tags: { building: 'yes', name: 'Test House' },
  geometry: [
    { lat: 42.52, lon: -70.89 },
    { lat: 42.5202, lon: -70.89 },
    { lat: 42.5202, lon: -70.8897 },
    { lat: 42.52, lon: -70.8897 },
    { lat: 42.52, lon: -70.89 },
  ],
}
const street = {
  type: 'way',
  id: 2,
  tags: { highway: 'pedestrian', name: 'Test Alley' },
  geometry: [
    { lat: 42.52, lon: -70.89 },
    { lat: 42.521, lon: -70.89 },
  ],
}

function stop(id, lat, lon, viewpoint = { lat, lon }) {
  return { id, name: id, lat, lon, viewpoint, geofenceRadiusM: 30 }
}

function doc(stops, elements = [square, street]) {
  return { city: 'test-city', stops, elements }
}

describe('distanceToElementM', () => {
  it('is 0 inside a building', () => {
    expect(distanceToElementM({ lat: 42.5201, lon: -70.88985 }, square)).toBe(0)
  })

  it('measures to the outline, not the centre', () => {
    // 0.0003 deg north of the north wall is ~33 m.
    const distance = distanceToElementM({ lat: 42.5205, lon: -70.88985 }, square)
    expect(distance).toBeGreaterThan(30)
    expect(distance).toBeLessThan(36)
  })

  it('treats a street as a line, even when you stand on it', () => {
    expect(distanceToElementM({ lat: 42.5205, lon: -70.89 }, street)).toBeLessThan(0.5)
  })

  it('measures a node as a point', () => {
    const node = { type: 'node', id: 3, lat: 42.52, lon: -70.89 }
    expect(distanceToElementM({ lat: 42.521, lon: -70.89 }, node)).toBeCloseTo(111.2, 0)
  })

  it('handles a multipolygon relation (inside an outer ring)', () => {
    const relation = {
      type: 'relation',
      id: 4,
      tags: { type: 'multipolygon' },
      members: [{ type: 'way', role: 'outer', geometry: square.geometry }],
    }
    expect(distanceToElementM({ lat: 42.5201, lon: -70.88985 }, relation)).toBe(0)
  })

  it('returns null for an element without geometry', () => {
    expect(distanceToElementM({ lat: 1, lon: 1 }, { type: 'way', id: 5 })).toBeNull()
  })
})

describe('parseOsmRef', () => {
  it('accepts type/id and rejects anything else', () => {
    expect(parseOsmRef('way/123')).toEqual({ type: 'way', id: 123 })
    expect(parseOsmRef('relation/9')).toEqual({ type: 'relation', id: 9 })
    expect(parseOsmRef('way:123')).toBeNull()
    expect(parseOsmRef('area/1')).toBeNull()
  })
})

describe('validateLandmarks', () => {
  const tour = (stops) => ({ city: 'test-city', stops })

  it('passes a stop on the landmark', () => {
    const result = validateLandmarks(
      tour([stop('a', 42.5201, -70.88985)]),
      doc({ a: { osm: 'way/1' } }),
      'L',
    )
    expect(result).toEqual({ errors: [], notices: [] })
  })

  it('fails a stop beyond geofence radius + sidewalk allowance', () => {
    // ~111 m north of the building.
    const { errors } = validateLandmarks(
      tour([stop('a', 42.5212, -70.88985)]),
      doc({ a: { osm: 'way/1' } }),
      'L',
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(
      /marker is \d+ m, viewpoint is \d+ m from way\/1 "Test House"/,
    )
    expect(errors[0]).toContain('the limit is 60 m')
  })

  it('fails when only the viewpoint is far away', () => {
    const { errors } = validateLandmarks(
      tour([stop('a', 42.5201, -70.88985, { lat: 42.5212, lon: -70.88985 })]),
      doc({ a: { osm: 'way/1' } }),
      'L',
    )
    expect(errors[0]).toMatch(/: viewpoint is \d+ m/)
  })

  it('accepts a reviewed override up to its maxDistanceM, and reports it', () => {
    const override = {
      maxDistanceM: 150,
      reason: 'Only visible from across the plaza; checked on the map.',
      reviewedBy: 'Site Critic',
    }
    const { errors, notices } = validateLandmarks(
      tour([stop('a', 42.5212, -70.88985)]),
      doc({ a: { osm: 'way/1', override } }),
      'L',
    )
    expect(errors).toEqual([])
    expect(notices[0]).toContain('allowed up to 150 m')
    expect(notices[0]).toContain('[reviewed by Site Critic]')
  })

  it('still fails beyond the override, and when an override has no reviewer or reason', () => {
    const far = validateLandmarks(
      tour([stop('a', 42.5212, -70.88985)]),
      doc({
        a: {
          osm: 'way/1',
          override: { maxDistanceM: 80, reason: 'x'.repeat(30), reviewedBy: 'R' },
        },
      }),
      'L',
    )
    expect(far.errors.some((error) => error.includes('the limit is 60 m'))).toBe(true)

    const unsigned = validateLandmarks(
      tour([stop('a', 42.5212, -70.88985)]),
      doc({ a: { osm: 'way/1', override: { maxDistanceM: 200, reason: 'because' } } }),
      'L',
    )
    expect(unsigned.errors.some((error) => error.includes('.reason:'))).toBe(true)
    expect(unsigned.errors.some((error) => error.includes('.reviewedBy:'))).toBe(true)
  })

  it('rejects an override that is no longer needed', () => {
    const { errors } = validateLandmarks(
      tour([stop('a', 42.5201, -70.88985)]),
      doc({
        a: {
          osm: 'way/1',
          override: { maxDistanceM: 200, reason: 'x'.repeat(30), reviewedBy: 'R' },
        },
      }),
      'L',
    )
    expect(errors[0]).toContain('no longer needed')
  })

  it('requires an entry for every stop, and no entries for stops that do not exist', () => {
    const { errors } = validateLandmarks(
      tour([stop('a', 42.5201, -70.88985)]),
      doc({ b: { osm: 'way/1' } }),
      'L',
    )
    expect(errors.some((error) => error.includes('stops.a: no landmark entry'))).toBe(
      true,
    )
    expect(errors.some((error) => error.includes('stops.b: is not a stop'))).toBe(true)
  })

  it('requires a reviewed override when there is no OSM landmark', () => {
    const bare = validateLandmarks(
      tour([stop('a', 42.5201, -70.88985)]),
      doc({ a: { osm: null } }),
      'L',
    )
    expect(bare.errors[0]).toContain('cannot be measured')
    const reviewed = validateLandmarks(
      tour([stop('a', 42.5201, -70.88985)]),
      doc({
        a: {
          osm: null,
          override: {
            reason: 'Demolished; site fixed by the city marker.',
            reviewedBy: 'R',
          },
        },
      }),
      'L',
    )
    expect(reviewed.errors).toEqual([])
    expect(reviewed.notices[0]).toContain('not measured')
  })

  it('fails two stops on the same landmark unless sharedWith says so', () => {
    const stops = [stop('a', 42.5201, -70.88985), stop('b', 42.5201, -70.8899)]
    const shared = validateLandmarks(
      tour(stops),
      doc({ a: { osm: 'way/1' }, b: { osm: 'way/1' } }),
      'L',
    )
    expect(shared.errors[0]).toContain('same landmark')
    const allowed = validateLandmarks(
      tour(stops),
      doc({
        a: { osm: 'way/1' },
        b: {
          osm: 'way/1',
          override: {
            sharedWith: 'a',
            reason: 'Front and back of one building.',
            reviewedBy: 'R',
          },
        },
      }),
      'L',
    )
    expect(allowed.errors).toEqual([])
  })

  it('fails when the snapshot is missing or a ref has not been fetched', () => {
    expect(validateLandmarks(tour([]), undefined, 'L').errors[0]).toContain('missing')
    const { errors } = validateLandmarks(
      tour([stop('a', 42.52, -70.89)]),
      doc({ a: { osm: 'node/99' } }),
      'L',
    )
    expect(errors[0]).toContain('fetch-landmarks')
  })
})
