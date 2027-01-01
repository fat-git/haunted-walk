/**
 * Build-time walking-route computation over a committed OSM way snapshot.
 *
 * Pure module: no filesystem, no network. `compute-routes.mjs` feeds it the
 * Overpass snapshot and the tour, and writes the committed `route.geojson`.
 *
 * Pedestrian semantics: every walkable way is traversable in both directions
 * (one-way signs do not bind a walker), and only sidewalk-legal public ways
 * are walkable at all. Anything private, indoor, or motorway-class is dropped
 * before routing, so a computed route can never cut through private property.
 */

export const WALKABLE_HIGHWAYS = new Set([
  'footway',
  'path',
  'pedestrian',
  'steps',
  'living_street',
  'residential',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'service',
  'primary_link',
  'secondary_link',
  'tertiary_link',
])

export const MAX_SNAP_DISTANCE_M = 80

/**
 * Viewpoint-connector safety bounds (Security finding F1). The route geometry
 * is `[viewpoint, ...path, viewpoint]`: the straight lines bridging each
 * viewpoint to the routed path are the only parts not matched against the
 * snapshot, so they are validated explicitly:
 *
 * - MAX_CONNECTOR_LENGTH_M caps the straight connector from the nearest
 *   public walkable way to the viewpoint — a viewpoint deeper than this into
 *   a block cannot be reached without crossing non-public ground.
 * - CONNECTOR_CORRIDOR_M caps how far any point of the drawn connector may
 *   stray from every public walkable way, so the line can never cut across a
 *   private lot between the path and the viewpoint.
 */
export const MAX_CONNECTOR_LENGTH_M = 10
export const CONNECTOR_CORRIDOR_M = 12

/** Walking pace used for duration estimates: 1.3 m/s ≈ 4.7 km/h. */
export const WALKING_SPEED_MPS = 1.3

export function pointDistanceMeters(from, to) {
  const earthRadiusM = 6_371_000
  const toRadians = (degrees) => (degrees * Math.PI) / 180
  const lat1 = toRadians(from.lat)
  const lat2 = toRadians(to.lat)
  const deltaLat = toRadians(to.lat - from.lat)
  const deltaLon = toRadians(to.lon - from.lon)
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2
  return earthRadiusM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Routing costs for ways and crossings a walker may use but should not be
 * sent along when a sidewalk or a marked crossing does the same job
 * (FAT-291). Dijkstra minimises these costs; the reported leg distance stays
 * the real walked distance.
 *
 * - SERVICE_COST_MULTIPLIER: per-metre multiplier on `highway=service` alleys
 *   and back lanes. Legal to walk, but a tour prefers the street's sidewalk.
 * - UNMARKED_CROSSING_PENALTY_M: a fixed cost, in metres of detour, for each
 *   unmarked road crossing. A route will walk up to this much further to use
 *   a marked or signalled crossing instead. It is charged for
 *   1. a `footway=crossing` way with `crossing=unmarked` or no `crossing`
 *      tag that crosses a main road (tertiary or above) or a road with
 *      separately mapped sidewalks. An unmarked crossing of a minor street or
 *      an alley mouth, where the sidewalk simply continues, costs nothing
 *      extra; a crossing that touches no road at all is charged, since what
 *      it crosses is unknown. And
 *   2. stepping from a minor way (alley, footway, path, pedestrian way,
 *      unclassified road) onto the carriageway of a road whose sidewalks are
 *      mapped as separate ways (`sidewalk*=separate`), where no crossing way
 *      meets it, e.g. from an alley straight across the carriageway into the
 *      alley opposite. Charged once per excursion, half at each end.
 * - CARRIAGEWAY_COST_MULTIPLIER: per-metre multiplier for walking along such
 *   a carriageway rather than its mapped sidewalks.
 *   Unmarked crossings stay allowed, so no leg is cut off when they are the
 *   only way across.
 */
export const SERVICE_COST_MULTIPLIER = 1.5
export const CARRIAGEWAY_COST_MULTIPLIER = 1.5
export const UNMARKED_CROSSING_PENALTY_M = 150

/** `access` values that keep a bridge open to the walking public. */
const PUBLIC_ACCESS = new Set(['yes', 'permissive', 'designated', 'public'])

/** Pedestrian-only way classes (sidewalks, paths, stairs, plazas). */
const PEDESTRIAN_WAYS = new Set(['footway', 'path', 'steps', 'pedestrian'])

/** `parking=*` values that mark a way as part of a parking structure. */
const PARKING_STRUCTURES = new Set(['multi-storey', 'underground', 'rooftop'])

function layerAboveGround(tags) {
  const layer = Number.parseFloat(tags.layer)
  return Number.isFinite(layer) && layer > 0
}

function isBridge(tags) {
  return typeof tags.bridge === 'string' && tags.bridge !== 'no'
}

/**
 * Is this way inside or through a building, a garage, or a station rather
 * than on the public street (FAT-291)? These are rejected even when the way
 * carries no access restriction, because OSM rarely tags them as private.
 */
function isNonPublicStructure(tags) {
  const highway = tags.highway
  // Building passages: an alley or footway that runs under or through a
  // building, and service ways covered by one.
  if (tags.tunnel === 'building_passage') return true
  if (highway === 'service' && tags.covered === 'yes') return true
  // Pedestrian tunnels: underground walkways such as Chicago's Pedway and
  // station underpasses, which run through stations and basements and may
  // close or sit inside fare control. A walker on a tour stays on the street.
  // A way tagged as a street sidewalk passing under a structure (e.g. under
  // an elevated station) is still the sidewalk.
  if (
    PEDESTRIAN_WAYS.has(highway) &&
    typeof tags.tunnel === 'string' &&
    tags.tunnel !== 'no' &&
    tags.footway !== 'sidewalk'
  )
    return true

  // Parking garages: aisles, any way tagged as part of a parking structure,
  // and service-road decks above ground that are not tagged as bridges.
  if (tags.service === 'parking_aisle') return true
  if (tags.amenity === 'parking' || PARKING_STRUCTURES.has(tags.parking)) return true
  if (highway === 'service' && layerAboveGround(tags) && !isBridge(tags)) return true

  // Stations: platforms, and bridges that are restricted or enclosed. An
  // enclosed (`bridge=covered`) footway or stair bridge is a station or
  // skyway connector, which may sit inside fare control or a building.
  if (tags.railway === 'platform' || tags.public_transport === 'platform') return true
  if (isBridge(tags)) {
    if (typeof tags.access === 'string' && !PUBLIC_ACCESS.has(tags.access)) return true
    if (tags.bridge === 'covered' || tags.covered === 'yes') return true
  }

  // Crossings explicitly tagged as not a place to cross.
  if (tags.footway === 'crossing' && tags.crossing === 'no') return true
  return false
}

/**
 * Is this OSM way somewhere a pedestrian on a public sidewalk may walk?
 * Private, no-access, indoor, and motorway-class ways are never walkable,
 * nor are building passages, parking-garage ways, station platforms and
 * enclosed or restricted bridges (FAT-291).
 * An explicit `foot=yes` rescues an otherwise restricted classification
 * (e.g. a riverside cycleway that formally allows pedestrians), but not a
 * way that is inside a structure.
 */
export function isWalkableWay(way) {
  const tags = way?.tags
  if (!isPlainObject(tags)) return false
  const highway = tags.highway
  if (typeof highway !== 'string') return false
  const footYes = tags.foot === 'yes'
  if (!footYes && !WALKABLE_HIGHWAYS.has(highway)) return false
  if (!footYes && (tags.access === 'private' || tags.access === 'no')) return false
  if (tags.foot === 'private' || tags.foot === 'no') return false
  if (tags.indoor === 'yes' || highway === 'corridor') return false
  if (isNonPublicStructure(tags)) return false
  return true
}

/** Per-metre routing cost multiplier for a walkable way (FAT-291). */
export function wayCostMultiplier(way) {
  const tags = way?.tags
  if (!isPlainObject(tags)) return 1
  if (tags.highway === 'service') return SERVICE_COST_MULTIPLIER
  if (hasSeparateSidewalks(tags)) return CARRIAGEWAY_COST_MULTIPLIER
  return 1
}

/** A `footway=crossing` way with no marking: `crossing=unmarked` or untagged. */
export function isUnmarkedCrossing(way) {
  const tags = way?.tags
  return (
    isPlainObject(tags) &&
    tags.footway === 'crossing' &&
    (tags.crossing === undefined || tags.crossing === 'unmarked')
  )
}

/** Road classes where an unmarked mid-block crossing is a real hazard. */
const MAIN_ROADS = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
])

/**
 * Street classes a walker follows through an intersection. Stepping from one
 * of these onto a separate-sidewalk carriageway at a junction is an ordinary
 * intersection crossing, so it is not charged; stepping onto it from an
 * alley, footway, path or other minor way is a mid-block dash and is.
 */
const STREET_CLASSES = new Set([...MAIN_ROADS, 'residential', 'living_street'])

const SIDEWALK_KEYS = ['sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right']
const NOT_A_CARRIAGEWAY = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway'])

/** A road whose sidewalks are mapped as separate ways next to it. */
function hasSeparateSidewalks(tags) {
  return (
    typeof tags.highway === 'string' &&
    !NOT_A_CARRIAGEWAY.has(tags.highway) &&
    SIDEWALK_KEYS.some((key) => tags[key] === 'separate')
  )
}

function nodeKey(coordinate) {
  return `${coordinate[1]},${coordinate[0]}`
}

function keyToCoordinate(key) {
  const [lat, lon] = key.split(',')
  return { lat: Number(lat), lon: Number(lon) }
}

/**
 * Build an undirected walking graph from Overpass ways (`out body geom`):
 * nodes are coordinates, edges connect consecutive geometry positions, and
 * each edge remembers its way's street name, real distance and routing cost.
 * `nodePenaltyM` holds the carriageway nodes that cost extra to pass through
 * (FAT-291). Deterministic: ways are read in snapshot order and parallel
 * edges keep the lowest cost, breaking ties by distance, then street name.
 */
export function buildWalkGraph(ways) {
  const adjacency = new Map()
  const segments = []

  function addEdge(
    fromKey,
    toKey,
    distanceM,
    costM,
    streetName,
    wayKind,
    chargesTransition,
  ) {
    if (fromKey === toKey || !(distanceM > 0)) return
    for (const [u, v] of [
      [fromKey, toKey],
      [toKey, fromKey],
    ]) {
      let edges = adjacency.get(u)
      if (!edges) {
        edges = new Map()
        adjacency.set(u, edges)
      }
      const existing = edges.get(v)
      if (
        existing === undefined ||
        costM < existing.costM ||
        (costM === existing.costM &&
          (distanceM < existing.distanceM ||
            (distanceM === existing.distanceM &&
              (streetName ?? '') < (existing.streetName ?? ''))))
      ) {
        edges.set(v, {
          distanceM,
          costM,
          streetName: streetName ?? null,
          wayKind,
          chargesTransition,
        })
      }
    }
  }

  function wayNodeKeys(way) {
    const geometry = Array.isArray(way?.geometry) ? way.geometry : []
    return geometry.filter(isPlainObject).map((point) => nodeKey([point.lon, point.lat]))
  }

  // Nodes where walking through means crossing a carriageway with no crossing
  // way: nodes of roads with separately mapped sidewalks, minus the nodes a
  // crossing way meets (which carry their own cost, if unmarked).
  const carriagewayNodes = new Set()
  const mainRoadNodes = new Set()
  const roadNodes = new Set()
  const crossingNodes = new Set()
  for (const way of ways) {
    const tags = way?.tags
    if (!isPlainObject(tags) || typeof tags.highway !== 'string') continue
    const keys = wayNodeKeys(way)
    if (hasSeparateSidewalks(tags)) {
      for (const key of keys) carriagewayNodes.add(key)
    }
    if (MAIN_ROADS.has(tags.highway)) {
      for (const key of keys) mainRoadNodes.add(key)
    }
    if (!NOT_A_CARRIAGEWAY.has(tags.highway)) {
      for (const key of keys) roadNodes.add(key)
    }
    if (tags.footway === 'crossing' && isWalkableWay(way)) {
      for (const key of keys) crossingNodes.add(key)
    }
  }
  const nodePenaltyM = new Map()
  for (const key of carriagewayNodes) {
    if (!crossingNodes.has(key)) nodePenaltyM.set(key, UNMARKED_CROSSING_PENALTY_M)
  }

  /** Does this unmarked crossing way cross a main or separate-sidewalk road? */
  function crossesHazardousRoad(way) {
    const keys = wayNodeKeys(way)
    if (!keys.some((key) => roadNodes.has(key))) return true
    return keys.some((key) => mainRoadNodes.has(key) || carriagewayNodes.has(key))
  }

  for (const way of ways) {
    if (!isWalkableWay(way)) continue
    const geometry = Array.isArray(way.geometry) ? way.geometry : []
    const name = typeof way.tags?.name === 'string' ? way.tags.name : null
    const kind = way.tags?.highway ?? 'footway'
    const multiplier = wayCostMultiplier(way)
    const carriageway = hasSeparateSidewalks(way.tags)
    const chargesTransition = !carriageway && !STREET_CLASSES.has(kind)
    const pieces = []
    for (let i = 0; i < geometry.length - 1; i++) {
      const from = geometry[i]
      const to = geometry[i + 1]
      if (!isPlainObject(from) || !isPlainObject(to)) continue
      pieces.push({
        from,
        to,
        distanceM: pointDistanceMeters(
          { lat: from.lat, lon: from.lon },
          { lat: to.lat, lon: to.lon },
        ),
      })
    }
    // An unmarked crossing costs a fixed penalty for the whole way, spread
    // over its edges by length so crossing it end to end pays it once.
    const wayLengthM = pieces.reduce((sum, piece) => sum + piece.distanceM, 0)
    const crossingPenaltyM =
      isUnmarkedCrossing(way) && crossesHazardousRoad(way)
        ? UNMARKED_CROSSING_PENALTY_M
        : 0
    for (const { from, to, distanceM } of pieces) {
      const fromKey = nodeKey([from.lon, from.lat])
      const toKey = nodeKey([to.lon, to.lat])
      const costM =
        distanceM * multiplier +
        (wayLengthM > 0 ? (crossingPenaltyM * distanceM) / wayLengthM : 0)
      addEdge(fromKey, toKey, distanceM, costM, name, kind, chargesTransition)
      segments.push([
        { lat: from.lat, lon: from.lon },
        { lat: to.lat, lon: to.lon },
      ])
    }
  }

  return { adjacency, segments, nodePenaltyM }
}

/** Nearest graph node to the point, or null when nothing is within the limit. */
export function snapToGraph(graph, point, maxDistanceM = MAX_SNAP_DISTANCE_M) {
  let best = null
  for (const key of graph.adjacency.keys()) {
    const coordinate = keyToCoordinate(key)
    const distance = pointDistanceMeters(point, coordinate)
    if (distance > maxDistanceM) continue
    if (
      best === null ||
      distance < best.distanceM ||
      (distance === best.distanceM && key < best.key)
    ) {
      best = { key, distanceM: distance }
    }
  }
  return best
}

class MinHeap {
  constructor() {
    this.items = []
  }

  push(item) {
    this.items.push(item)
    let i = this.items.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (this.before(this.items[i], this.items[parent])) {
        ;[this.items[i], this.items[parent]] = [this.items[parent], this.items[i]]
        i = parent
      } else break
    }
  }

  before(a, b) {
    if (a.distanceM !== b.distanceM) return a.distanceM < b.distanceM
    return a.key < b.key
  }

  pop() {
    const top = this.items[0]
    const last = this.items.pop()
    if (this.items.length > 0) {
      this.items[0] = last
      let i = 0
      for (;;) {
        const left = 2 * i + 1
        const right = left + 1
        let smallest = i
        if (
          left < this.items.length &&
          this.before(this.items[left], this.items[smallest])
        )
          smallest = left
        if (
          right < this.items.length &&
          this.before(this.items[right], this.items[smallest])
        )
          smallest = right
        if (smallest === i) break
        ;[this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]]
        i = smallest
      }
    }
    return top
  }

  get size() {
    return this.items.length
  }
}

/**
 * Stepping between the carriageway of a separate-sidewalk road and a minor
 * way (alley, footway, path, steps, pedestrian way, unclassified road) where
 * no crossing way meets it costs half of UNMARKED_CROSSING_PENALTY_M at each
 * end. Passing straight across from one minor way to another pays the full
 * penalty once, however many roadway nodes the walker then passes; streets
 * meeting at an intersection are not charged (see STREET_CLASSES). A leg's
 * own endpoints (a snapped viewpoint) are never charged.
 */
function makeTransitionPenalty(graph, fromKey, toKey) {
  const penalties = graph.nodePenaltyM
  const half = (key) =>
    key === fromKey || key === toKey ? 0 : (penalties?.get(key) ?? 0) / 2
  return (u, v, edge) => (edge.chargesTransition ? half(u) + half(v) : 0)
}

/**
 * Cheapest walking path between two graph nodes: distance weighted by
 * `wayCostMultiplier`, plus the unmarked-crossing penalties (FAT-291).
 * Deterministic: equal-cost
 * candidates tie-break on node key. Returns the node-key path from `fromKey`
 * to `toKey`, or null when no walkable connection exists.
 */
export function shortestPath(graph, fromKey, toKey) {
  if (fromKey === toKey) return [fromKey]
  const transitionPenaltyM = makeTransitionPenalty(graph, fromKey, toKey)
  const distances = new Map([[fromKey, 0]])
  const predecessors = new Map()
  const done = new Set()
  const heap = new MinHeap()
  heap.push({ key: fromKey, distanceM: 0 })

  while (heap.size > 0) {
    const current = heap.pop()
    if (done.has(current.key)) continue
    done.add(current.key)
    if (current.key === toKey) break

    const edges = graph.adjacency.get(current.key)
    if (!edges) continue
    for (const [next, edge] of edges) {
      if (done.has(next)) continue
      // `distanceM` on heap entries is the accumulated routing cost. Passing
      // through an unmarked carriageway node costs extra; ending on one
      // (a snapped viewpoint) does not.
      const candidate =
        current.distanceM + edge.costM + transitionPenaltyM(current.key, next, edge)
      if (!distances.has(next) || candidate < distances.get(next)) {
        distances.set(next, candidate)
        predecessors.set(next, current.key)
        heap.push({ key: next, distanceM: candidate })
      }
    }
  }

  if (!distances.has(toKey)) return null
  const path = []
  for (let key = toKey; ; key = predecessors.get(key)) {
    path.push(key)
    if (key === fromKey) break
  }
  return path.reverse()
}

function edgeBetween(graph, fromKey, toKey) {
  return graph.adjacency.get(fromKey)?.get(toKey) ?? null
}

/**
 * Distance from a point to a segment, in meters, using a local equirectangular
 * projection (accurate at tour-block scales).
 */
export function pointToSegmentDistanceM(point, a, b) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180
  const cosLat = Math.cos(
    (toRadians(point.lat) + toRadians(a.lat) + toRadians(b.lat)) / 3,
  )
  const px = point.lon * cosLat
  const py = point.lat
  const ax = a.lon * cosLat
  const ay = a.lat
  const bx = b.lon * cosLat
  const by = b.lat
  const dx = bx - ax
  const dy = by - ay
  const lengthSquared = dx * dx + dy * dy
  let t = lengthSquared > 0 ? ((px - ax) * dx + (py - ay) * dy) / lengthSquared : 0
  t = Math.max(0, Math.min(1, t))
  const cx = ax + t * dx
  const cy = ay + t * dy
  const earthRadiusM = 6_371_000
  const centralAngle = Math.hypot(px - cx, py - cy) * (Math.PI / 180)
  return earthRadiusM * centralAngle
}

function distanceToSegmentsM(point, segments) {
  let best = Infinity
  for (const [a, b] of segments) {
    const distance = pointToSegmentDistanceM(point, a, b)
    if (distance < best) best = distance
  }
  return best
}

/**
 * Validate one viewpoint connector: the straight line the route draws between
 * the viewpoint and its snapped node on the routed path (Security finding F1).
 * Returns null when the connector is safe, otherwise the failure message body.
 */
export function validateViewpointConnector(graph, viewpoint, snap) {
  const { segments } = graph
  const gapM = distanceToSegmentsM(viewpoint, segments)
  if (gapM > MAX_CONNECTOR_LENGTH_M) {
    return `is ${gapM.toFixed(1)} m from the nearest public walkable way — the straight connector is longer than the ${MAX_CONNECTOR_LENGTH_M} m bound`
  }

  const node = keyToCoordinate(snap.key)
  const lengthM = pointDistanceMeters(viewpoint, node)
  const sampleCount = Math.max(1, Math.ceil(lengthM))
  let worstOffM = 0
  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount
    const point = {
      lat: viewpoint.lat + (node.lat - viewpoint.lat) * t,
      lon: viewpoint.lon + (node.lon - viewpoint.lon) * t,
    }
    worstOffM = Math.max(worstOffM, distanceToSegmentsM(point, segments))
  }
  if (worstOffM > CONNECTOR_CORRIDOR_M) {
    return `connector leaves the walkable-way corridor (${worstOffM.toFixed(1)} m off the nearest public way at worst, limit ${CONNECTOR_CORRIDOR_M} m)`
  }
  return null
}

const COMPASS_POINTS = [
  [22.5, 'north'],
  [67.5, 'northeast'],
  [112.5, 'east'],
  [157.5, 'southeast'],
  [202.5, 'south'],
  [247.5, 'southwest'],
  [292.5, 'west'],
  [337.5, 'northwest'],
  [361, 'north'],
]

function compassHeading(bearingDegrees) {
  const normalized = ((bearingDegrees % 360) + 360) % 360
  for (const [limit, label] of COMPASS_POINTS) {
    if (normalized < limit) return label
  }
  return 'north'
}

function bearingDegrees(from, to) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180
  const lat1 = toRadians(from.lat)
  const lat2 = toRadians(to.lat)
  const deltaLon = toRadians(to.lon - from.lon)
  const y = Math.sin(deltaLon) * Math.cos(lat2)
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

/**
 * Collapse the node path into named-street steps: consecutive edges on the
 * same street merge, so a street split across OSM ways reads as one step.
 * Consecutive unnamed edges of the same kind (sidewalk pieces) merge too.
 */
export function pathSteps(graph, nodePath) {
  const steps = []
  for (let i = 0; i < nodePath.length - 1; i++) {
    const edge = edgeBetween(graph, nodePath[i], nodePath[i + 1])
    if (!edge) continue
    const from = keyToCoordinate(nodePath[i])
    const to = keyToCoordinate(nodePath[i + 1])
    const last = steps[steps.length - 1]
    const sameStreet = last && last.streetName === edge.streetName
    const sameUnnamed =
      last &&
      last.streetName === null &&
      edge.streetName === null &&
      last.kind === edge.wayKind
    if (sameStreet || sameUnnamed) {
      last.to = to
      last.distanceM += edge.distanceM
    } else {
      steps.push({
        streetName: edge.streetName,
        kind: edge.wayKind,
        from,
        to,
        distanceM: edge.distanceM,
      })
    }
  }
  return steps
}

function turnPhrase(before, after) {
  const delta =
    ((bearingDegrees(before.from, before.to) -
      bearingDegrees(after.from, after.to) +
      540) %
      360) -
    180
  if (Math.abs(delta) < 25) return 'continue on'
  if (delta > 0) return 'turn right onto'
  return 'turn left onto'
}

function describeStreet(steps, index) {
  const step = steps[index]
  if (step.streetName) return step.streetName
  const labels = {
    footway: 'the sidewalk',
    steps: 'the steps',
    pedestrian: 'the pedestrian way',
    path: 'the path',
    // Unnamed public service ways in the Quarter read as alleys to a walker;
    // "service lane" sounded like a driveway and named nothing the OSM way
    // actually carries (QA note D2).
    service: 'the alley',
  }
  return labels[step.kind] ?? 'the street'
}

/**
 * One honest walking instruction per leg, composed from the streets the path
 * actually follows. Up to three turns are named; anything further collapses
 * into "continue" so instructions stay scannable on a phone.
 */
export function composeInstruction(steps, arrivalName, distanceM) {
  if (steps.length === 0) {
    return `Walk to ${arrivalName} (${formatDistance(distanceM)}).`
  }

  const initialBearing = bearingDegrees(steps[0].from, steps[0].to)
  const parts = [`Head ${compassHeading(initialBearing)} on ${describeStreet(steps, 0)}`]

  const turnLimit = 3
  const turnCount = Math.min(steps.length - 1, turnLimit)
  for (let i = 1; i <= turnCount; i++) {
    parts.push(`${turnPhrase(steps[i - 1], steps[i])} ${describeStreet(steps, i)}`)
  }

  return `${parts.join(', then ')} to ${arrivalName} (${formatDistance(distanceM)}).`
}

function formatDistance(distanceM) {
  return `${Math.round(distanceM)} m`
}

/**
 * Compute the walking route for a tour: one leg per stop pair, in tour order.
 * Legs that cannot be reached on public walkable ways are reported (returned
 * in `unroutableLegs`) rather than silently routed through private property,
 * and unsafe viewpoint connectors (Security finding F1) are reported in
 * `connectorFailures`.
 */
export function computeTourRoute(graph, stops) {
  const legs = []
  const unroutableLegs = []
  const snapFailures = []
  const connectorFailures = []

  for (let i = 0; i < stops.length - 1; i++) {
    const fromStop = stops[i]
    const toStop = stops[i + 1]
    const fromSnap = snapToGraph(graph, fromStop.viewpoint)
    const toSnap = snapToGraph(graph, toStop.viewpoint)

    if (!fromSnap) {
      snapFailures.push(
        `${fromStop.id}: viewpoint is more than ${MAX_SNAP_DISTANCE_M} m from any public walkable way`,
      )
      continue
    }
    if (!toSnap) {
      snapFailures.push(
        `${toStop.id}: viewpoint is more than ${MAX_SNAP_DISTANCE_M} m from any public walkable way`,
      )
      continue
    }

    const fromConnector = validateViewpointConnector(graph, fromStop.viewpoint, fromSnap)
    if (fromConnector) {
      connectorFailures.push(
        `${fromStop.id} -> ${toStop.id}: viewpoint connector for ${fromStop.id} ${fromConnector}`,
      )
    }
    const toConnector = validateViewpointConnector(graph, toStop.viewpoint, toSnap)
    if (toConnector) {
      connectorFailures.push(
        `${fromStop.id} -> ${toStop.id}: viewpoint connector for ${toStop.id} ${toConnector}`,
      )
    }

    const nodePath = shortestPath(graph, fromSnap.key, toSnap.key)
    if (!nodePath) {
      unroutableLegs.push(
        `${fromStop.id} -> ${toStop.id}: no path over public walkable ways`,
      )
      continue
    }

    const pathCoordinates = nodePath.map(keyToCoordinate)
    const legCoordinates = [fromStop.viewpoint, ...pathCoordinates, toStop.viewpoint].map(
      (point) => [roundCoordinate(point.lon), roundCoordinate(point.lat)],
    )
    const coordinates = dedupeConsecutive(legCoordinates)

    const distanceM =
      pointDistanceMeters(fromStop.viewpoint, pathCoordinates[0]) +
      pathCoordinates
        .slice(0, -1)
        .reduce(
          (sum, point, index) =>
            sum + pointDistanceMeters(point, pathCoordinates[index + 1]),
          0,
        ) +
      pointDistanceMeters(pathCoordinates[pathCoordinates.length - 1], toStop.viewpoint)

    legs.push({
      from: fromStop.id,
      to: toStop.id,
      toName: toStop.name,
      coordinates,
      distanceM: Math.round(distanceM),
      steps: pathSteps(graph, nodePath),
    })
  }

  return { legs, unroutableLegs, snapFailures, connectorFailures }
}

function roundCoordinate(value) {
  return Math.round(value * 1e7) / 1e7
}

function dedupeConsecutive(coordinates) {
  const result = []
  for (const coordinate of coordinates) {
    const previous = result[result.length - 1]
    if (!previous || previous[0] !== coordinate[0] || previous[1] !== coordinate[1]) {
      result.push(coordinate)
    }
  }
  return result
}

/**
 * Assemble the committed route document. `generatedAt` comes from the OSM
 * snapshot's base timestamp so a rebuild over the same snapshot is
 * byte-for-byte reproducible.
 */
export function buildRouteDocument({ city, tour, legs, baseTimestamp }) {
  const coordinates = []
  for (const leg of legs) {
    const start = coordinates.length === 0 ? 0 : 1
    for (let i = start; i < leg.coordinates.length; i++) {
      coordinates.push(leg.coordinates[i])
    }
  }

  const maneuvers = legs.map((leg) => ({
    from: leg.from,
    to: leg.to,
    instruction: composeInstruction(leg.steps, leg.toName, leg.distanceM),
    distanceM: leg.distanceM,
    durationS: Math.round(leg.distanceM / WALKING_SPEED_MPS),
  }))

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates,
        },
        properties: {
          name: `${tour.name} walking route`,
          mode: 'walking',
        },
      },
    ],
    metadata: {
      schemaVersion: 1,
      city,
      tour: tour.id,
      status: 'computed',
      note: `Walking route computed at build time from the committed OSM way snapshot (base timestamp ${baseTimestamp}); public walkable ways only, no live routing.`,
      generatedAt: baseTimestamp,
      stops: tour.stops.map((stop) => stop.id),
      maneuvers,
    },
  }
}
