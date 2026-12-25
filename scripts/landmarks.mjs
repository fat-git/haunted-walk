/**
 * Landmark distance check (FAT-245).
 *
 * Every stop in a live tour is tied to the OpenStreetMap element that is the
 * named landmark, in a committed snapshot `data/osm/landmarks/<city>.json`
 * (written by `scripts/fetch-landmarks.mjs`). The validator measures how far
 * the stop's map marker and its viewpoint are from that landmark's geometry,
 * offline, and fails above the narration trigger radius plus a sidewalk
 * allowance. A stop 3 km from Rainbow Row, or 1.6 km from the Witch House,
 * can no longer pass.
 *
 * The snapshot shape:
 *
 *   {
 *     "city": "<city-id>",
 *     "stops": {
 *       "<stop-id>": { "osm": "way/123" },
 *       "<stop-id>": {
 *         "osm": "node/456",
 *         "override": { "maxDistanceM": 90, "reason": "...", "reviewedBy": "..." }
 *       },
 *       "<stop-id>": {
 *         "osm": null,
 *         "override": { "reason": "No OSM feature: ...", "reviewedBy": "..." }
 *       }
 *     },
 *     "osm3s": { ... },             // from Overpass
 *     "elements": [ ... ]           // Overpass `out body geom` for every osm ref
 *   }
 */

/** Added to a stop's geofence radius: the width of a street and its sidewalks. */
export const SIDEWALK_ALLOWANCE_M = 30
/** An override has to say why, in a sentence, not a word. */
export const MIN_OVERRIDE_REASON_CHARS = 20

const OSM_TYPES = ['node', 'way', 'relation']
const ENTRY_KEYS = ['osm', 'name', 'override']
const OVERRIDE_KEYS = ['maxDistanceM', 'sharedWith', 'reason', 'reviewedBy']
const METERS_PER_DEGREE = (6_371_000 * Math.PI) / 180

export function parseOsmRef(value) {
  if (typeof value !== 'string') return null
  const match = /^(node|way|relation)\/(\d+)$/.exec(value)
  if (!match) return null
  return { type: match[1], id: Number(match[2]) }
}

function isPoint(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    Number.isFinite(value.lat) &&
    Number.isFinite(value.lon)
  )
}

/** Local flat projection around `origin`, in metres. Accurate to well under 1% at walking scale. */
function projector(origin) {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180)
  return (point) => ({
    x: (point.lon - origin.lon) * cosLat * METERS_PER_DEGREE,
    y: (point.lat - origin.lat) * METERS_PER_DEGREE,
  })
}

function distanceToSegment(p, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Even-odd ray cast over a set of segments; works for multipolygon rings without assembling them. */
function insideBySegments(p, segments) {
  let inside = false
  for (const [a, b] of segments) {
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside
    }
  }
  return inside
}

function isClosed(geometry) {
  if (geometry.length < 4) return false
  const first = geometry[0]
  const last = geometry[geometry.length - 1]
  return first.lat === last.lat && first.lon === last.lon
}

/** A closed way is an area unless it is a street or barrier loop not tagged area=yes. */
function wayIsArea(element) {
  const tags = element.tags ?? {}
  if (tags.area === 'yes') return true
  if (tags.area === 'no') return false
  if (tags.highway || tags.barrier || tags.waterway) return false
  return true
}

function segmentsOf(geometry) {
  const segments = []
  for (let index = 1; index < geometry.length; index += 1) {
    segments.push([geometry[index - 1], geometry[index]])
  }
  return segments
}

/**
 * Shortest distance in metres from `point` to an Overpass element's geometry:
 * 0 inside a building or area, else the distance to its outline, line or node.
 * Returns null if the element carries no usable geometry.
 */
export function distanceToElementM(point, element) {
  const project = projector(point)
  const p = { x: 0, y: 0 }

  if (element.type === 'node') {
    if (!isPoint(element)) return null
    const q = project(element)
    return Math.hypot(q.x, q.y)
  }

  const lines = []
  const points = []
  let area
  if (element.type === 'way') {
    const geometry = (element.geometry ?? []).filter(isPoint)
    if (geometry.length === 0) return null
    lines.push(geometry)
    area = isClosed(geometry) && wayIsArea(element)
  } else if (element.type === 'relation') {
    for (const member of element.members ?? []) {
      if (member.type === 'node' && isPoint(member)) points.push(member)
      if (Array.isArray(member.geometry)) {
        const geometry = member.geometry.filter(isPoint)
        if (geometry.length > 0) lines.push(geometry)
      }
    }
    const kind = element.tags?.type
    area = kind === 'multipolygon' || kind === 'building'
  } else {
    return null
  }
  if (lines.length === 0 && points.length === 0) return null

  const segments = lines.flatMap((geometry) =>
    geometry.length === 1
      ? [[project(geometry[0]), project(geometry[0])]]
      : segmentsOf(geometry.map(project)),
  )
  if (area && insideBySegments(p, segments)) return 0

  let best = Infinity
  for (const [a, b] of segments) best = Math.min(best, distanceToSegment(p, a, b))
  for (const member of points) {
    const q = project(member)
    best = Math.min(best, Math.hypot(q.x, q.y))
  }
  return best
}

function elementLabel(element, ref) {
  const name = element?.tags?.name
  return name ? `${ref} "${name}"` : ref
}

function validateOverride(override, path, stopIds, errors) {
  if (override === undefined) return
  if (override === null || typeof override !== 'object' || Array.isArray(override)) {
    errors.push(`${path}: must be an object`)
    return
  }
  for (const key of Object.keys(override)) {
    if (!OVERRIDE_KEYS.includes(key)) errors.push(`${path}.${key}: unknown key`)
  }
  if (
    typeof override.reason !== 'string' ||
    override.reason.trim().length < MIN_OVERRIDE_REASON_CHARS
  ) {
    errors.push(
      `${path}.reason: say why this stop may break the rule (at least ${MIN_OVERRIDE_REASON_CHARS} characters)`,
    )
  }
  if (typeof override.reviewedBy !== 'string' || override.reviewedBy.trim() === '') {
    errors.push(
      `${path}.reviewedBy: name the reviewer (not the author) who checked this on a map`,
    )
  }
  if (
    override.maxDistanceM !== undefined &&
    !(Number.isFinite(override.maxDistanceM) && override.maxDistanceM > 0)
  ) {
    errors.push(`${path}.maxDistanceM: must be a positive number of metres`)
  }
  if (override.sharedWith !== undefined && !stopIds.has(override.sharedWith)) {
    errors.push(`${path}.sharedWith: "${override.sharedWith}" is not a stop in this tour`)
  }
}

/**
 * Checks one tour against its landmark snapshot. `label` prefixes every
 * message (e.g. `data/osm/landmarks/salem-ma.json`). Returns `{ errors,
 * notices }`; notices list the stops that rely on an override, so a reviewer
 * sees every exception on every build.
 */
export function validateLandmarks(tour, doc, label) {
  const errors = []
  const notices = []
  const stops = Array.isArray(tour?.stops) ? tour.stops : []

  if (doc === undefined || doc === null) {
    errors.push(
      `${label}: missing. Every live city needs a landmark snapshot (docs/ADD_A_CITY.md, step 4c)`,
    )
    return { errors, notices }
  }
  if (doc.city !== tour.city) {
    errors.push(`${label}: city must be "${tour.city}"`)
  }
  const entries = doc.stops && typeof doc.stops === 'object' ? doc.stops : {}
  const elements = new Map(
    (Array.isArray(doc.elements) ? doc.elements : []).map((element) => [
      `${element.type}/${element.id}`,
      element,
    ]),
  )
  const stopIds = new Set(stops.map((stop) => stop?.id))

  for (const stopId of Object.keys(entries)) {
    if (!stopIds.has(stopId)) {
      errors.push(`${label}: stops.${stopId}: is not a stop in the tour; remove it`)
    }
  }

  const byLandmark = new Map()
  for (const stop of stops) {
    if (!stop || typeof stop.id !== 'string') continue
    const path = `${label}: stops.${stop.id}`
    const entry = entries[stop.id]
    if (!entry || typeof entry !== 'object') {
      errors.push(
        `${path}: no landmark entry. Map "${stop.name}" to its OSM element ("osm": "way/123") or add a reviewed override`,
      )
      continue
    }
    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.includes(key)) errors.push(`${path}.${key}: unknown key`)
    }
    const override = entry.override
    validateOverride(override, `${path}.override`, stopIds, errors)

    if (entry.osm === null) {
      if (!override) {
        errors.push(
          `${path}: "osm" is null, so the location cannot be measured; add an override saying why and who checked it, or cut the stop`,
        )
      } else {
        notices.push(
          `${stop.id}: not measured (no OSM landmark): ${override.reason} [reviewed by ${override.reviewedBy}]`,
        )
      }
      continue
    }
    const ref = parseOsmRef(entry.osm)
    if (!ref || !OSM_TYPES.includes(ref.type)) {
      errors.push(`${path}.osm: must be "node/<id>", "way/<id>" or "relation/<id>"`)
      continue
    }
    const element = elements.get(entry.osm)
    if (!element) {
      errors.push(
        `${path}.osm: ${entry.osm} is not in elements; run node scripts/fetch-landmarks.mjs ${tour.city}`,
      )
      continue
    }

    const sharing = byLandmark.get(entry.osm)
    if (sharing) {
      const allowed =
        override?.sharedWith === sharing ||
        entries[sharing]?.override?.sharedWith === stop.id
      if (!allowed) {
        errors.push(
          `${path}: maps to the same landmark ${elementLabel(element, entry.osm)} as "${sharing}". One place listed as two stops? Merge them, or add an override with sharedWith`,
        )
      }
    } else {
      byLandmark.set(entry.osm, stop.id)
    }

    const radius = Number.isFinite(stop.geofenceRadiusM) ? stop.geofenceRadiusM : 0
    const limit = radius + SIDEWALK_ALLOWANCE_M
    const measured = []
    if (isPoint(stop)) measured.push(['marker', distanceToElementM(stop, element)])
    if (isPoint(stop.viewpoint)) {
      measured.push(['viewpoint', distanceToElementM(stop.viewpoint, element)])
    }
    if (measured.some(([, distance]) => distance === null)) {
      errors.push(`${path}.osm: ${entry.osm} has no geometry; re-run fetch-landmarks`)
      continue
    }
    const worst = Math.max(0, ...measured.map(([, distance]) => distance))
    const over = measured.filter(([, distance]) => distance > limit)

    if (over.length === 0) {
      if (override?.maxDistanceM !== undefined) {
        errors.push(
          `${path}.override.maxDistanceM: no longer needed (now ${Math.round(worst)} m, limit ${limit} m); remove it`,
        )
      }
      continue
    }
    const detail = over
      .map(([which, distance]) => `${which} is ${Math.round(distance)} m`)
      .join(', ')
    if (Number.isFinite(override?.maxDistanceM) && worst <= override.maxDistanceM) {
      notices.push(
        `${stop.id}: ${detail} from ${elementLabel(element, entry.osm)}, allowed up to ${override.maxDistanceM} m: ${override.reason} [reviewed by ${override.reviewedBy}]`,
      )
      continue
    }
    errors.push(
      `${path}: ${detail} from ${elementLabel(element, entry.osm)}; the limit is ${limit} m (geofence ${radius} m + ${SIDEWALK_ALLOWANCE_M} m sidewalk allowance). Move the stop to the landmark, or add a reviewed override`,
    )
  }

  return { errors, notices }
}
