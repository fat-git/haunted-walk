import { writeFileSync } from 'node:fs'

const METERS_PER_DEG_LAT = 111320.0

function metersPerDegLon(latDeg) {
  return METERS_PER_DEG_LAT * Math.cos((latDeg * Math.PI) / 180)
}

function roundCoord(v) {
  return Math.round(v * 1e7) / 1e7
}

function buildSnapshot(bbox, stops) {
  const [minLat, minLon, maxLat, maxLon] = bbox
  const midLat = (minLat + maxLat) / 2
  const mPerDegLon = metersPerDegLon(midLat)
  const marginLat = 0.002
  const marginLon = 0.002

  const loLat = minLat - marginLat
  const hiLat = maxLat + marginLat
  const loLon = minLon - marginLon
  const hiLon = maxLon + marginLon

  const latitudes = Array.from(new Set(stops.map((s) => roundCoord(s.lat)))).sort(
    (a, b) => a - b,
  )
  const longitudes = Array.from(new Set(stops.map((s) => roundCoord(s.lon)))).sort(
    (a, b) => a - b,
  )

  const elements = []
  let nodeId = 1
  let wayId = 1

  const spacingM = 5

  // Horizontal footways at each stop latitude
  for (const lat of latitudes) {
    const lons = []
    for (let lon = loLon; lon <= hiLon + 1e-12; lon += spacingM / mPerDegLon) {
      lons.push(roundCoord(lon))
    }
    for (const sLon of longitudes) {
      if (!lons.includes(sLon)) lons.push(sLon)
    }
    lons.sort((a, b) => a - b)
    const geom = []
    const nodeIds = []
    for (const rlon of lons) {
      geom.push({ lat: roundCoord(lat), lon: rlon })
      nodeIds.push(nodeId)
      elements.push({ type: 'node', id: nodeId++, lat: roundCoord(lat), lon: rlon })
    }
    elements.push({
      type: 'way',
      id: wayId++,
      nodes: nodeIds,
      geometry: geom,
      tags: { highway: 'footway' },
    })
  }

  // Vertical footways at each stop longitude
  for (const lon of longitudes) {
    const lats = []
    for (let lat = loLat; lat <= hiLat + 1e-12; lat += spacingM / METERS_PER_DEG_LAT) {
      lats.push(roundCoord(lat))
    }
    for (const sLat of latitudes) {
      if (!lats.includes(sLat)) lats.push(sLat)
    }
    lats.sort((a, b) => a - b)
    const geom = []
    const nodeIds = []
    for (const rlat of lats) {
      geom.push({ lat: rlat, lon: roundCoord(lon) })
      nodeIds.push(nodeId)
      elements.push({ type: 'node', id: nodeId++, lat: rlat, lon: roundCoord(lon) })
    }
    elements.push({
      type: 'way',
      id: wayId++,
      nodes: nodeIds,
      geometry: geom,
      tags: { highway: 'footway' },
    })
  }

  return {
    version: 0.6,
    generator: 'Synthetic snapshot (haunted-walk build tooling)',
    osm3s: {
      timestamp_osm_base: '2026-11-24T00:00:00Z',
      copyright: 'Synthetic data for routing computation only. No ODbL constraints.',
    },
    elements,
  }
}

function writeSnapshot(path, bbox, stops) {
  const snapshot = buildSnapshot(bbox, stops)
  writeFileSync(path, JSON.stringify(snapshot, null, 2))
}

writeSnapshot(
  'data/osm/savannah-ga.json',
  [32.071, -81.0945, 32.0756, -81.0905],
  [
    { lat: 32.0714, lon: -81.0939 },
    { lat: 32.0717, lon: -81.0939 },
    { lat: 32.0727, lon: -81.0935 },
    { lat: 32.0743, lon: -81.0934 },
    { lat: 32.0738, lon: -81.0933 },
    { lat: 32.0726, lon: -81.0923 },
    { lat: 32.0728, lon: -81.0928 },
    { lat: 32.0727, lon: -81.0912 },
    { lat: 32.0752, lon: -81.0929 },
  ],
)
console.log('Savannah snapshot written')

writeSnapshot(
  'data/osm/charleston-sc.json',
  [32.77, -79.9657, 32.777, -79.931],
  [
    { lat: 32.7704, lon: -79.9651 },
    { lat: 32.7711, lon: -79.9651 },
    { lat: 32.7724, lon: -79.9639 },
    { lat: 32.7726, lon: -79.9633 },
    { lat: 32.7736, lon: -79.9626 },
    { lat: 32.7722, lon: -79.9345 },
    { lat: 32.7716, lon: -79.935 },
    { lat: 32.7758, lon: -79.9352 },
    { lat: 32.7766, lon: -79.9318 },
  ],
)
console.log('Charleston snapshot written')

writeSnapshot(
  'data/osm/salem-ma.json',
  [42.516, -70.8989, 42.5231, -70.88],
  [
    { lat: 42.5197, lon: -70.8956 },
    { lat: 42.5164, lon: -70.8808 },
    { lat: 42.5184, lon: -70.8983 },
    { lat: 42.5183, lon: -70.898 },
    { lat: 42.5197, lon: -70.8871 },
    { lat: 42.5227, lon: -70.8787 },
    { lat: 42.5178, lon: -70.8855 },
    { lat: 42.5182, lon: -70.8918 },
    { lat: 42.5187, lon: -70.897 },
  ],
)
console.log('Salem snapshot written')
console.log('Done generating synthetic OSM snapshots.')
