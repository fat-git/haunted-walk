/**
 * The tour data contract.
 *
 * These types mirror the JSON files under `public/tours/`. The build-time
 * validator in `scripts/tour-schema.mjs` enforces the same rules for data that
 * is added without a code change. Keep the two in step.
 */

export type LegendLabel = 'Legend' | 'Local legend'

export type ViewpointAccess = 'public-sidewalk'

export type RouteStatus = 'placeholder' | 'computed'

export type ImageLicense =
  | 'CC0'
  | 'PD'
  | 'CC-BY-2.0'
  | 'CC-BY-3.0'
  | 'CC-BY-4.0'
  | 'CC-BY-SA-2.0'
  | 'CC-BY-SA-3.0'
  | 'CC-BY-SA-4.0'

export type FunFactKind = 'fact' | 'legend'

export interface Image {
  /** Path relative to the tour folder, e.g. `images/<stop-id>-1.jpg`. */
  src: string
  /** Describes what is visible; non-empty, at most 160 characters. */
  alt: string
  /** Author or photographer; non-empty. */
  credit: string
  license: ImageLicense
  /** https URL of the file page on commons.wikimedia.org; attribution link only. */
  sourceUrl: string
  caption?: string
}

export interface FunFact {
  text: string
  kind: FunFactKind
  sourceUrl: string
}

export interface Quiz {
  question: string
  options: string[]
  answerIndex: number
  explanation: string
}

export interface ExtraStory {
  text: string
}

/** Optional per-tour override for the playful visit rank (defaults in code). */
export interface TourProgressConfig {
  /** Labels from lowest to highest rank; defaults are in `lib/progress.ts`. */
  rankLabels?: string[]
  /** Score cutoffs (ascending); defaults are in `lib/progress.ts`. */
  rankThresholds?: number[]
}

export interface GeoPoint {
  lat: number
  lon: number
}

/**
 * The public spot the app routes to and geofences. It is never the private
 * address itself: the walker stays on the sidewalk outside.
 */
export interface Viewpoint extends GeoPoint {
  access: ViewpointAccess
  description: string
}

export interface TourStop extends GeoPoint {
  id: string
  name: string
  address: string
  viewpoint: Viewpoint
  geofenceRadiusM: number
  narration: string
  /** Absent means this stop tells history only — no legend is told here. */
  legendLabel?: LegendLabel
  sources: string[]
  images?: Image[]
  lookFor?: string
  discuss?: string
  funFact?: FunFact
  quiz?: Quiz
  funFacts?: FunFact[]
  quizzes?: Quiz[]
  extraStory?: ExtraStory
  challenge?: string
}

export interface Tour {
  schemaVersion: 1
  id: string
  city: string
  name: string
  description: string
  stops: TourStop[]
  /** Optional override for rank labels/thresholds (defaults in code). */
  progress?: TourProgressConfig
}

/** Backwards-compatible name for the tour file as a whole. */
export type TourMetadata = Tour

/**
 * Start-screen city card (FAT-214). The walk numbers are copied from the tour
 * and route so the start screen can show every city without loading them all;
 * the build (`validate-tours.mjs`) fails if they drift.
 */
export interface CityCard {
  /** One line that sells the walk; at most 90 characters. */
  hook: string
  /** The tour describes itself as an evening walk. */
  afterDark?: boolean
  stops: number
  distanceKm: number
  distanceMi: number
  /** Walking plus narration, rounded to 5 minutes (same as the in-app estimate). */
  minutes: number
  /** One freely licensed photo; `src` is relative to the city's tour folder. */
  image: Image
}

export interface CityEntry {
  id: string
  name: string
  defaultTour: string
  description: string
  card: CityCard
}

export interface CityRegistry {
  schemaVersion: 1
  cities: CityEntry[]
  /**
   * FAT-240: ids of cities taken offline while their tour is re-checked. Old
   * links and remembered choices for these show a "temporarily offline"
   * notice and the city picker instead of a tour.
   */
  offline?: string[]
}

export interface Maneuver {
  from: string
  to: string
  instruction: string
  distanceM: number
  durationS: number
}

export interface RouteFeature {
  type: 'Feature'
  geometry: {
    type: 'LineString'
    /** GeoJSON order: [longitude, latitude]. */
    coordinates: Array<[number, number]>
  }
  properties: Record<string, unknown>
}

export interface RouteMetadata {
  schemaVersion: 1
  city: string
  tour: string
  status: RouteStatus
  note?: string
  generatedAt: string
  stops: string[]
  maneuvers: Maneuver[]
}

export interface RouteFile {
  type: 'FeatureCollection'
  features: RouteFeature[]
  metadata: RouteMetadata
}
