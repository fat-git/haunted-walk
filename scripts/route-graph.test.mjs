import { describe, expect, it } from 'vitest'
import {
  MAX_CONNECTOR_LENGTH_M,
  MAX_SNAP_DISTANCE_M,
  CARRIAGEWAY_COST_MULTIPLIER,
  SERVICE_COST_MULTIPLIER,
  UNMARKED_CROSSING_PENALTY_M,
  buildRouteDocument,
  buildWalkGraph,
  composeInstruction,
  computeTourRoute,
  isUnmarkedCrossing,
  isWalkableWay,
  pathSteps,
  snapToGraph,
  shortestPath,
  wayCostMultiplier,
} from './route-graph.mjs'

function way(id, tags, coordinates) {
  return {
    type: 'way',
    id,
    tags,
    geometry: coordinates.map(([lat, lon]) => ({ lat, lon })),
  }
}

// A five-point square grid: streets A (north side) and B (south side) run
// east-west, street C runs north-south on the west, all 100 m per side.
const GRID = [
  way(1, { highway: 'residential', name: 'A Street' }, [
    [29.95, -90.0],
    [29.95, -90.001],
  ]),
  way(2, { highway: 'residential', name: 'B Street' }, [
    [29.949, -90.0],
    [29.949, -90.001],
  ]),
  way(3, { highway: 'residential', name: 'C Street' }, [
    [29.95, -90.0],
    [29.949, -90.0],
  ]),
]

function gridGraph() {
  return buildWalkGraph(GRID)
}

describe('isWalkableWay', () => {
  it('accepts public sidewalk-legal highways', () => {
    expect(
      isWalkableWay(
        way(1, { highway: 'footway' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(true)
    expect(
      isWalkableWay(
        way(2, { highway: 'pedestrian', name: 'Jackson Square' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(true)
    expect(
      isWalkableWay(
        way(3, { highway: 'residential', name: 'X' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(true)
  })

  it('rejects private, no-access, indoor, and motorized-only ways', () => {
    expect(
      isWalkableWay(
        way(1, { highway: 'footway', access: 'private' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(false)
    expect(
      isWalkableWay(
        way(2, { highway: 'residential', access: 'no' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(false)
    expect(
      isWalkableWay(
        way(3, { highway: 'footway', foot: 'no' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(false)
    expect(
      isWalkableWay(
        way(4, { highway: 'corridor', indoor: 'yes' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(false)
    expect(
      isWalkableWay(
        way(5, { highway: 'motorway' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(false)
    expect(
      isWalkableWay(
        way(6, { highway: 'cycleway' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(false)
  })

  it('lets an explicit foot=yes rescue a restricted classification', () => {
    expect(
      isWalkableWay(
        way(1, { highway: 'cycleway', foot: 'yes' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(true)
    expect(
      isWalkableWay(
        way(2, { highway: 'footway', access: 'private', foot: 'yes' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(true)
  })

  it('rejects ways without tags or a highway classification', () => {
    expect(isWalkableWay({ type: 'way', id: 1, geometry: [] })).toBe(false)
    expect(
      isWalkableWay(
        way(1, { name: 'mystery' }, [
          [0, 0],
          [0, 1],
        ]),
      ),
    ).toBe(false)
  })
})

describe('isWalkableWay: non-public structures (FAT-291)', () => {
  const LINE = [
    [0, 0],
    [0, 1],
  ]
  const walkable = (tags) => isWalkableWay(way(1, tags, LINE))

  it('rejects building passages and service ways covered by a building', () => {
    expect(
      walkable({ highway: 'service', service: 'alley', tunnel: 'building_passage' }),
    ).toBe(false)
    expect(
      walkable({ highway: 'footway', name: 'Pedway', tunnel: 'building_passage' }),
    ).toBe(false)
    expect(walkable({ highway: 'service', covered: 'yes' })).toBe(false)
    // A covered sidewalk (gallery or arcade) is still a public sidewalk.
    expect(walkable({ highway: 'footway', footway: 'sidewalk', covered: 'yes' })).toBe(
      true,
    )
    // foot=yes does not turn the inside of a building into a sidewalk.
    expect(
      walkable({ highway: 'footway', tunnel: 'building_passage', foot: 'yes' }),
    ).toBe(false)
  })

  it('rejects pedestrian tunnels but keeps a sidewalk passing under a structure', () => {
    // State St underpass: stairs and footways down into the Pedway/station level.
    expect(walkable({ highway: 'footway', tunnel: 'yes', layer: '-1' })).toBe(false)
    expect(walkable({ highway: 'steps', tunnel: 'yes', layer: '-1' })).toBe(false)
    expect(walkable({ highway: 'footway', tunnel: 'covered' })).toBe(false)
    expect(walkable({ highway: 'footway', tunnel: 'no' })).toBe(true)
    // Adams/Wabash: the street sidewalk under the elevated station.
    expect(
      walkable({ highway: 'footway', footway: 'sidewalk', tunnel: 'yes', layer: '-1' }),
    ).toBe(true)
    // A road tunnel is not a pedestrian tunnel; it stays a street.
    expect(walkable({ highway: 'service', tunnel: 'yes', layer: '-1' })).toBe(true)
  })

  it('rejects parking-garage ways', () => {
    expect(walkable({ highway: 'service', service: 'parking_aisle' })).toBe(false)
    expect(walkable({ highway: 'service', service: 'parking_aisle', layer: '1' })).toBe(
      false,
    )
    expect(walkable({ highway: 'service', amenity: 'parking' })).toBe(false)
    expect(walkable({ highway: 'service', parking: 'multi-storey' })).toBe(false)
    // An above-ground service deck that is not a bridge is a garage level.
    expect(walkable({ highway: 'service', layer: '1' })).toBe(false)
    expect(walkable({ highway: 'service', layer: '2.5' })).toBe(false)
    // Ground-level and bridged service ways stay walkable.
    expect(walkable({ highway: 'service', layer: '0' })).toBe(true)
    expect(walkable({ highway: 'service', layer: '1', bridge: 'yes' })).toBe(true)
    expect(walkable({ highway: 'service', parking: 'lane' })).toBe(true)
  })

  it('rejects station platforms and restricted or enclosed bridges', () => {
    expect(walkable({ highway: 'footway', railway: 'platform' })).toBe(false)
    expect(walkable({ highway: 'footway', public_transport: 'platform' })).toBe(false)
    expect(
      walkable({ highway: 'footway', bridge: 'yes', layer: '1', access: 'customers' }),
    ).toBe(false)
    expect(walkable({ highway: 'footway', bridge: 'yes', access: 'destination' })).toBe(
      false,
    )
    // Adams/Wabash: covered stair and footway bridges up to the L station.
    expect(walkable({ highway: 'footway', bridge: 'covered', layer: '1' })).toBe(false)
    expect(
      walkable({ highway: 'steps', bridge: 'yes', covered: 'yes', layer: '1' }),
    ).toBe(false)
    // An open public footbridge is fine.
    expect(walkable({ highway: 'footway', bridge: 'yes', layer: '1' })).toBe(true)
    expect(walkable({ highway: 'footway', bridge: 'yes', access: 'permissive' })).toBe(
      true,
    )
  })

  it('rejects crossings tagged crossing=no and keeps unmarked ones walkable', () => {
    expect(walkable({ highway: 'footway', footway: 'crossing', crossing: 'no' })).toBe(
      false,
    )
    // Unmarked crossings are penalised in routing, not banned.
    expect(
      walkable({ highway: 'footway', footway: 'crossing', crossing: 'unmarked' }),
    ).toBe(true)
    expect(walkable({ highway: 'footway', footway: 'crossing' })).toBe(true)
  })
})

describe('routing costs (FAT-291)', () => {
  it('weights service ways by the service multiplier and nothing else', () => {
    const line = [
      [0, 0],
      [0, 1],
    ]
    expect(SERVICE_COST_MULTIPLIER).toBeGreaterThan(1)
    expect(wayCostMultiplier(way(1, { highway: 'service' }, line))).toBe(
      SERVICE_COST_MULTIPLIER,
    )
    expect(
      wayCostMultiplier(way(2, { highway: 'service', service: 'alley' }, line)),
    ).toBe(SERVICE_COST_MULTIPLIER)
    expect(wayCostMultiplier(way(3, { highway: 'footway' }, line))).toBe(1)
    expect(wayCostMultiplier(way(4, { highway: 'residential' }, line))).toBe(1)
    // The carriageway of a road whose sidewalks are mapped separately.
    expect(
      wayCostMultiplier(
        way(5, { highway: 'secondary', 'sidewalk:both': 'separate' }, line),
      ),
    ).toBe(CARRIAGEWAY_COST_MULTIPLIER)
  })

  it('identifies unmarked crossings', () => {
    const line = [
      [0, 0],
      [0, 1],
    ]
    const crossing = (extra) =>
      isUnmarkedCrossing(
        way(1, { highway: 'footway', footway: 'crossing', ...extra }, line),
      )
    expect(crossing({})).toBe(true)
    expect(crossing({ crossing: 'unmarked' })).toBe(true)
    expect(crossing({ crossing: 'marked' })).toBe(false)
    expect(crossing({ crossing: 'traffic_signals' })).toBe(false)
    expect(crossing({ crossing: 'uncontrolled' })).toBe(false)
    expect(isUnmarkedCrossing(way(2, { highway: 'footway' }, line))).toBe(false)
  })

  it('prefers a sidewalk over a slightly shorter service alley', () => {
    // A detour alley 1.3× the straight line (~184 m) loses to the ~200 m sidewalk
    // only because of the multiplier: 184 × 1.5 > 200.
    const graph = buildWalkGraph([
      way(1, { highway: 'footway', footway: 'sidewalk' }, [
        [0, 0],
        [0.0009, 0],
        [0.0009, 0.0009],
      ]),
      way(2, { highway: 'service', service: 'alley' }, [
        [0, 0],
        [0.0002, 0.0007],
        [0.0009, 0.0009],
      ]),
    ])
    const path = shortestPath(graph, '0,0', '0.0009,0.0009')
    expect(path).toEqual(['0,0', '0.0009,0', '0.0009,0.0009'])
    expect(pathSteps(graph, path).every((step) => step.kind === 'footway')).toBe(true)
  })

  it('still uses a service alley when the sidewalk detour is much longer', () => {
    // Penalised, not banned: a 141 m alley (cost ~212) beats a 1 km sidewalk.
    const graph = buildWalkGraph([
      way(1, { highway: 'footway', footway: 'sidewalk' }, [
        [0, 0],
        [0.0045, 0],
        [0.0045, 0.0009],
        [0.0009, 0.0009],
      ]),
      way(2, { highway: 'service', service: 'alley' }, [
        [0, 0],
        [0.0009, 0.0009],
      ]),
    ])
    expect(shortestPath(graph, '0,0', '0.0009,0.0009')).toEqual(['0,0', '0.0009,0.0009'])
  })

  // A north-south road on lon 0 with a sidewalk on each side (lon ±0.0001,
  // about 11 m off) and a marked crossing 0.0005° (~55 m) north. Walking from
  // the west sidewalk at lat 0 to the east sidewalk at lat 0 can cross
  // directly (unmarked, or straight through the carriageway) or use the
  // marked crossing: ~55 + 22 + 55 = ~133 m.
  function crossingScene({ roadTags, direct }) {
    return buildWalkGraph([
      way(1, roadTags, [
        [-0.002, 0],
        [0, 0],
        [0.0005, 0],
        [0.002, 0],
      ]),
      way(2, { highway: 'footway', footway: 'sidewalk' }, [
        [-0.002, -0.0001],
        [0, -0.0001],
        [0.0005, -0.0001],
        [0.002, -0.0001],
      ]),
      way(3, { highway: 'footway', footway: 'sidewalk' }, [
        [-0.002, 0.0001],
        [0, 0.0001],
        [0.0005, 0.0001],
        [0.002, 0.0001],
      ]),
      way(4, { highway: 'footway', footway: 'crossing', crossing: 'marked' }, [
        [0.0005, -0.0001],
        [0.0005, 0],
        [0.0005, 0.0001],
      ]),
      direct,
    ])
  }
  const DIRECT_LINE = [
    [0, -0.0001],
    [0, 0],
    [0, 0.0001],
  ]
  const MAIN_ROAD = { highway: 'secondary', name: 'State Street' }
  const SEPARATE_SIDEWALKS = { ...MAIN_ROAD, 'sidewalk:both': 'separate' }
  const crossesDirectly = (path) => path.includes('0,0')

  it('sends walkers to a marked crossing instead of an unmarked one on a main road', () => {
    expect(UNMARKED_CROSSING_PENALTY_M).toBeGreaterThan(111)
    for (const crossingTags of [{ crossing: 'unmarked' }, {}]) {
      const graph = crossingScene({
        roadTags: MAIN_ROAD,
        direct: way(
          5,
          { highway: 'footway', footway: 'crossing', ...crossingTags },
          DIRECT_LINE,
        ),
      })
      const path = shortestPath(graph, '0,-0.0001', '0,0.0001')
      expect(crossesDirectly(path)).toBe(false)
      expect(path).toContain('0.0005,0')
    }
  })

  it('still crosses directly when the direct crossing is marked', () => {
    const graph = crossingScene({
      roadTags: MAIN_ROAD,
      direct: way(
        5,
        { highway: 'footway', footway: 'crossing', crossing: 'traffic_signals' },
        DIRECT_LINE,
      ),
    })
    expect(shortestPath(graph, '0,-0.0001', '0,0.0001')).toEqual([
      '0,-0.0001',
      '0,0',
      '0,0.0001',
    ])
  })

  it('does not penalise an unmarked crossing of a minor street or alley mouth', () => {
    for (const roadTags of [
      { highway: 'unclassified', name: 'East Benton Place' },
      { highway: 'service', service: 'alley' },
    ]) {
      const graph = crossingScene({
        roadTags,
        direct: way(
          5,
          { highway: 'footway', footway: 'crossing', crossing: 'unmarked' },
          DIRECT_LINE,
        ),
      })
      expect(crossesDirectly(shortestPath(graph, '0,-0.0001', '0,0.0001'))).toBe(true)
    }
  })

  it('still uses an unmarked crossing when it is the only way across', () => {
    const graph = buildWalkGraph([
      way(1, MAIN_ROAD, [
        [-0.002, 0],
        [0, 0],
        [0.002, 0],
      ]),
      way(
        2,
        { highway: 'footway', footway: 'crossing', crossing: 'unmarked' },
        DIRECT_LINE,
      ),
    ])
    expect(shortestPath(graph, '0,-0.0001', '0,0.0001')).toEqual([
      '0,-0.0001',
      '0,0',
      '0,0.0001',
    ])
  })

  it('penalises crossing a separate-sidewalk carriageway where no crossing way meets it', () => {
    // Chicago leg 6: an alley on each side meets the State Street centreline
    // at the same node, with no crossing way there.
    const alleys = way(5, { highway: 'service', service: 'alley' }, [
      [0, -0.0005],
      [0, -0.0001],
      [0, 0],
      [0, 0.0001],
      [0, 0.0005],
    ])
    const separate = shortestPath(
      crossingScene({ roadTags: SEPARATE_SIDEWALKS, direct: alleys }),
      '0,-0.0001',
      '0,0.0001',
    )
    expect(crossesDirectly(separate)).toBe(false)
    expect(separate).toContain('0.0005,0')

    // Without separately mapped sidewalks, the road itself is the walking
    // surface and crossing at the junction costs nothing extra.
    const plain = shortestPath(
      crossingScene({ roadTags: MAIN_ROAD, direct: alleys }),
      '0,-0.0001',
      '0,0.0001',
    )
    expect(crossesDirectly(plain)).toBe(true)
  })

  it('does not charge a street crossing a separate-sidewalk road at an intersection', () => {
    // Savannah: Abercorn Street's centreline (no sidewalk tags) crosses a
    // street whose sidewalks are mapped separately. That is an ordinary
    // intersection crossing, not a mid-block dash.
    const street = way(5, { highway: 'residential', name: 'Abercorn Street' }, [
      [0, -0.0005],
      [0, -0.0001],
      [0, 0],
      [0, 0.0001],
      [0, 0.0005],
    ])
    const path = shortestPath(
      crossingScene({ roadTags: SEPARATE_SIDEWALKS, direct: street }),
      '0,-0.0005',
      '0,0.0005',
    )
    expect(crossesDirectly(path)).toBe(true)
  })

  it('charges one roadway excursion once, not at every node it passes', () => {
    // An alley meets a separate-sidewalk carriageway, the walker follows the
    // carriageway past 2 more nodes, then leaves by another alley. Cost:
    // (55 + 333 + 55) m x 1.5 + one 150 m penalty = ~816. The only other way
    // is a ~1111 m footway loop, which must lose. Charging every node would
    // add 4 x 150 and wrongly send the walker round the loop.
    const graph = buildWalkGraph([
      way(1, { highway: 'secondary', 'sidewalk:both': 'separate' }, [
        [0, 0],
        [0, 0.001],
        [0, 0.002],
        [0, 0.003],
      ]),
      way(2, { highway: 'service', service: 'alley' }, [
        [-0.0005, 0],
        [0, 0],
      ]),
      way(3, { highway: 'service', service: 'alley' }, [
        [0, 0.003],
        [-0.0005, 0.003],
      ]),
      way(4, { highway: 'footway' }, [
        [-0.0005, 0],
        [-0.004, 0],
        [-0.004, 0.003],
        [-0.0005, 0.003],
      ]),
    ])
    expect(shortestPath(graph, '-0.0005,0', '-0.0005,0.003')).toEqual([
      '-0.0005,0',
      '0,0',
      '0,0.001',
      '0,0.002',
      '0,0.003',
      '-0.0005,0.003',
    ])
  })

  it('does not charge the carriageway penalty at a leg endpoint', () => {
    const graph = crossingScene({
      roadTags: SEPARATE_SIDEWALKS,
      direct: way(5, { highway: 'service', service: 'alley' }, [
        [0, -0.0001],
        [0, 0],
      ]),
    })
    expect(graph.nodePenaltyM.get('0,0')).toBe(UNMARKED_CROSSING_PENALTY_M)
    // Nodes a crossing way meets are not charged.
    expect(graph.nodePenaltyM.has('0.0005,0')).toBe(false)
    expect(shortestPath(graph, '0,-0.0001', '0,0')).toEqual(['0,-0.0001', '0,0'])
  })
})

describe('computeTourRoute avoids non-public structures (FAT-291)', () => {
  it('reports a leg that can only be walked through a parking garage', () => {
    const graph = buildWalkGraph([
      way(1, { highway: 'footway' }, [
        [0, 0],
        [0, 0.0005],
      ]),
      way(2, { highway: 'service', service: 'parking_aisle', layer: '1' }, [
        [0, 0.0005],
        [0, 0.001],
      ]),
      way(3, { highway: 'footway' }, [
        [0, 0.001],
        [0, 0.0015],
      ]),
    ])
    expect(shortestPath(graph, '0,0', '0,0.0015')).toBeNull()
  })

  it('routes around a building passage when a street exists', () => {
    const graph = buildWalkGraph([
      way(1, { highway: 'service', service: 'alley', tunnel: 'building_passage' }, [
        [0, 0],
        [0, 0.001],
      ]),
      way(2, { highway: 'residential', name: 'Around Street' }, [
        [0, 0],
        [0.001, 0],
        [0.001, 0.001],
        [0, 0.001],
      ]),
    ])
    const path = shortestPath(graph, '0,0', '0,0.001')
    expect(path).toEqual(['0,0', '0.001,0', '0.001,0.001', '0,0.001'])
  })
})

describe('buildWalkGraph', () => {
  it('connects shared way endpoints into one graph', () => {
    const graph = gridGraph()
    expect(graph.adjacency.size).toBeGreaterThan(0)
    const path = shortestPath(graph, '29.949,-90.001', '29.95,-90')
    expect(path).not.toBeNull()
    expect(path[0]).toBe('29.949,-90.001')
    expect(path[path.length - 1]).toBe('29.95,-90')
  })

  it('treats edges as bidirectional (one-ways do not bind a walker)', () => {
    const graph = gridGraph()
    expect(shortestPath(graph, '29.95,-90', '29.949,-90.001')).not.toBeNull()
    expect(shortestPath(graph, '29.949,-90.001', '29.95,-90')).not.toBeNull()
  })

  it('keeps the shortest parallel edge between the same two points', () => {
    const graph = buildWalkGraph([
      ...GRID,
      way(9, { highway: 'footway' }, [
        [29.95, -90.0],
        [29.949, -90.0],
      ]),
    ])
    const path = shortestPath(graph, '29.95,-90', '29.949,-90')
    const steps = pathSteps(graph, path)
    // The direct footway (100 m) must beat the two-leg detour through A/B.
    expect(steps).toHaveLength(1)
    expect(steps[0].streetName).toBeNull()
  })
})

describe('shortestPath', () => {
  it('returns null when no walkable connection exists', () => {
    const graph = buildWalkGraph([
      way(1, { highway: 'residential' }, [
        [0, 0],
        [0, 1],
      ]),
      way(2, { highway: 'residential' }, [
        [2, 2],
        [2, 3],
      ]),
    ])
    expect(shortestPath(graph, '0,0', '2,2')).toBeNull()
  })
})

describe('snapToGraph', () => {
  it('snaps to the nearest walkable node within the limit', () => {
    const snapped = snapToGraph(gridGraph(), { lat: 29.9501, lon: -90.0005 })
    expect(snapped).not.toBeNull()
    expect(snapped.distanceM).toBeLessThanOrEqual(MAX_SNAP_DISTANCE_M)
  })

  it('returns null beyond the snap limit', () => {
    expect(snapToGraph(gridGraph(), { lat: 30.0, lon: -90.5 })).toBeNull()
  })
})

describe('pathSteps', () => {
  it('merges consecutive edges on the same street', () => {
    const graph = buildWalkGraph([
      way(1, { highway: 'residential', name: 'Long Street' }, [
        [0, 0],
        [0, 0.001],
      ]),
      way(2, { highway: 'residential', name: 'Long Street' }, [
        [0, 0.001],
        [0, 0.002],
      ]),
    ])
    const steps = pathSteps(graph, shortestPath(graph, '0,0', '0,0.002'))
    expect(steps).toHaveLength(1)
    expect(steps[0].streetName).toBe('Long Street')
  })
})

describe('composeInstruction', () => {
  it('names the street, turns, and arrival distance', () => {
    const steps = pathSteps(
      gridGraph(),
      shortestPath(gridGraph(), '29.95,-90', '29.949,-90.001'),
    )
    const distanceM = steps.reduce((sum, step) => sum + step.distanceM, 0)
    const instruction = composeInstruction(steps, 'The Stop', distanceM)
    expect(instruction).toContain('C Street')
    expect(instruction).toContain('B Street')
    expect(instruction).toContain('The Stop')
  })

  it('describes unnamed walkable ways by their kind, not as streets', () => {
    const graph = buildWalkGraph([
      way(1, { highway: 'footway' }, [
        [29.95, -90.0],
        [29.95, -90.001],
      ]),
    ])
    const steps = pathSteps(graph, shortestPath(graph, '29.95,-90', '29.95,-90.001'))
    const distanceM = steps.reduce((sum, step) => sum + step.distanceM, 0)
    expect(composeInstruction(steps, 'The Stop', distanceM)).toContain('the sidewalk')
  })

  it('describes an unnamed public service way as the alley, not a service lane', () => {
    const graph = buildWalkGraph([
      way(1, { highway: 'service' }, [
        [29.95, -90.0],
        [29.95, -90.001],
      ]),
    ])
    const steps = pathSteps(graph, shortestPath(graph, '29.95,-90', '29.95,-90.001'))
    const distanceM = steps.reduce((sum, step) => sum + step.distanceM, 0)
    const instruction = composeInstruction(steps, 'The Stop', distanceM)
    expect(instruction).toContain('the alley')
    expect(instruction).not.toContain('service lane')
  })
})

describe('computeTourRoute', () => {
  const stops = [
    {
      id: 'a',
      name: 'Stop A',
      viewpoint: { lat: 29.95, lon: -90.0 },
    },
    {
      id: 'b',
      name: 'Stop B',
      viewpoint: { lat: 29.95, lon: -90.001 },
    },
    {
      id: 'c',
      name: 'Stop C',
      viewpoint: { lat: 29.949, lon: -90.001 },
    },
  ]

  it('routes each leg in tour order over walkable ways', () => {
    const { legs, unroutableLegs, snapFailures, connectorFailures } = computeTourRoute(
      gridGraph(),
      stops,
    )
    expect(snapFailures).toHaveLength(0)
    expect(unroutableLegs).toHaveLength(0)
    expect(connectorFailures).toHaveLength(0)
    expect(legs.map((leg) => `${leg.from}->${leg.to}`)).toEqual(['a->b', 'b->c'])
    expect(legs[0].coordinates[0]).toEqual([-90.0, 29.95])
    expect(legs[0].coordinates[legs[0].coordinates.length - 1]).toEqual([-90.001, 29.95])
  })

  it('flags legs with no walkable path instead of routing them', () => {
    const isolated = [
      stops[0],
      {
        id: 'far',
        name: 'Far Stop',
        viewpoint: { lat: 30.0, lon: -90.5 },
      },
    ]
    const { legs, snapFailures } = computeTourRoute(gridGraph(), isolated)
    expect(legs).toHaveLength(0)
    expect(snapFailures).toHaveLength(1)
    expect(snapFailures[0]).toContain('far')
  })
})

describe('viewpoint connector validation (Security F1)', () => {
  // A 200 m east-west street whose only graph nodes are its endpoints, plus a
  // side arm hanging off the east endpoint (40 m north, reaching back west).
  const corridorGraph = () =>
    buildWalkGraph([
      way(1, { highway: 'residential', name: 'F Street' }, [
        [0, 0],
        [0, 0.0018],
      ]),
      way(2, { highway: 'residential', name: 'Side Arm' }, [
        [0, 0.0018],
        [0.00036, 0.0018],
        [0.00036, 0.0009],
      ]),
    ])

  it('accepts a viewpoint sitting on a public way', () => {
    const stops = [
      { id: 'a', name: 'Stop A', viewpoint: { lat: 0, lon: 0.0002 } },
      // Near F Street's east endpoint, so the snap and the drawn connector
      // both stay on the street itself.
      { id: 'b', name: 'Stop B', viewpoint: { lat: 0, lon: 0.0017 } },
    ]
    const { connectorFailures, unroutableLegs, snapFailures } = computeTourRoute(
      corridorGraph(),
      stops,
    )
    expect(snapFailures).toHaveLength(0)
    expect(unroutableLegs).toHaveLength(0)
    expect(connectorFailures).toHaveLength(0)
  })

  it('fails when the straight connector to the nearest public way exceeds the length bound', () => {
    const stops = [
      { id: 'a', name: 'Stop A', viewpoint: { lat: 0, lon: 0.0002 } },
      // ~17 m north of F Street's midpoint: over MAX_CONNECTOR_LENGTH_M.
      { id: 'b', name: 'Stop B', viewpoint: { lat: 0.00015, lon: 0.0005 } },
    ]
    const { connectorFailures } = computeTourRoute(corridorGraph(), stops)
    expect(connectorFailures).toHaveLength(1)
    expect(connectorFailures[0]).toContain('a -> b')
    expect(connectorFailures[0]).toContain('b')
    expect(connectorFailures[0]).toContain('nearest public walkable way')
    expect(Number(MAX_CONNECTOR_LENGTH_M)).toBeLessThan(16.7)
  })

  it('fails when the drawn connector leaves the walkable-way corridor', () => {
    const stops = [
      { id: 'a', name: 'Stop A', viewpoint: { lat: 0, lon: 0.0002 } },
      // Only 5 m off F Street (within the length bound), but the nearest graph
      // node is 35 m away on the side arm, so the straight drawn connector
      // crosses ground ~20 m from every public way.
      { id: 'b', name: 'Stop B', viewpoint: { lat: 0.000045, lon: 0.0009 } },
    ]
    const { connectorFailures } = computeTourRoute(corridorGraph(), stops)
    expect(connectorFailures).toHaveLength(1)
    expect(connectorFailures[0]).toContain('a -> b')
    expect(connectorFailures[0]).toContain('b')
    expect(connectorFailures[0]).toContain('corridor')
  })
})

describe('buildRouteDocument', () => {
  it('produces a deterministic computed route with one maneuver per leg', () => {
    const stops = [
      { id: 'a', name: 'Stop A', viewpoint: { lat: 29.95, lon: -90.0 } },
      { id: 'b', name: 'Stop B', viewpoint: { lat: 29.95, lon: -90.001 } },
    ]
    const { legs } = computeTourRoute(gridGraph(), stops)
    const tour = { id: 'test-tour', name: 'Test Tour', stops }
    const route = buildRouteDocument({
      city: 'test-city',
      tour,
      legs,
      baseTimestamp: '2026-01-01T00:00:00Z',
    })

    expect(route.type).toBe('FeatureCollection')
    expect(route.features).toHaveLength(1)
    expect(route.features[0].geometry.type).toBe('LineString')
    expect(route.metadata.status).toBe('computed')
    expect(route.metadata.generatedAt).toBe('2026-01-01T00:00:00Z')
    expect(route.metadata.stops).toEqual(['a', 'b'])
    expect(route.metadata.maneuvers).toHaveLength(1)
    expect(route.metadata.maneuvers[0]).toMatchObject({
      from: 'a',
      to: 'b',
      distanceM: expect.any(Number),
      durationS: expect.any(Number),
    })

    const again = buildRouteDocument({
      city: 'test-city',
      tour,
      legs,
      baseTimestamp: '2026-01-01T00:00:00Z',
    })
    expect(JSON.stringify(again)).toBe(JSON.stringify(route))
  })
})
