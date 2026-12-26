/**
 * Validation rules for the tour data contract.
 *
 * The rules live here, in one place, so the build-time CLI and the unit tests
 * use the same implementation. Nothing in this module reads the filesystem, so
 * it is safe to import from tests.
 *
 * The contract is deliberately strict: unknown fields are rejected so a typo
 * cannot silently ship uncited or misplaced content.
 */

export const SCHEMA_VERSION = 1
export const NARRATION_WORDS_PER_MINUTE = 150
export const NARRATION_MIN_SECONDS = 60
export const NARRATION_MAX_SECONDS = 120
export const MIN_STOPS = 2
export const MIN_SOURCES = 1
export const MAX_GEOFENCE_RADIUS_M = 500
export const MAX_VIEWPOINT_DISTANCE_M = 250
/**
 * The app centres each stop's geofence on its viewpoint (FAT-267). A stop's
 * geofence must stop at least this far short of the previous stop's
 * viewpoint, or a walker still standing at the previous stop auto-starts the
 * next stop's narration without walking there.
 */
export const MIN_GEOFENCE_CLEARANCE_M = 5
export const LEGEND_LABELS = ['Legend', 'Local legend']
export const VIEWPOINT_ACCESS = 'public-sidewalk'
export const ROUTE_STATUSES = ['placeholder', 'computed']
export const IMAGE_LICENSES = [
  'CC0',
  'PD',
  'CC-BY-2.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'CC-BY-SA-2.0',
  'CC-BY-SA-3.0',
  'CC-BY-SA-4.0',
]
export const MAX_IMAGE_ALT_CHARS = 160
export const IMAGE_KEYS = ['src', 'alt', 'credit', 'license', 'sourceUrl', 'caption']

export const FUN_FACT_KINDS = ['fact', 'legend']
export const MAX_LOOK_FOR_CHARS = 280
export const MAX_DISCUSS_CHARS = 280
export const MAX_FUN_FACT_TEXT_CHARS = 280
export const MAX_QUIZ_QUESTION_CHARS = 280
export const MAX_QUIZ_OPTION_CHARS = 120
export const MAX_QUIZ_EXPLANATION_CHARS = 280
export const MIN_QUIZ_OPTIONS = 2
export const MAX_QUIZ_OPTIONS = 4
export const FUN_FACT_KEYS = ['text', 'kind', 'sourceUrl']
export const QUIZ_KEYS = ['question', 'options', 'answerIndex', 'explanation']
export const MAX_FUN_FACTS = 6
export const MAX_QUIZZES = 3
export const FUN_FACTS_KEYS = ['text', 'kind', 'sourceUrl']
export const QUIZZES_KEYS = ['question', 'options', 'answerIndex', 'explanation']
export const EXTRA_STORY_KEYS = ['text']
export const MAX_EXTRA_STORY_WORDS = 160
export const MIN_EXTRA_STORY_WORDS = 80
export const MAX_CHALLENGE_CHARS = 160
export const PROGRESS_KEYS = ['rankLabels', 'rankThresholds']
export const MAX_RANKS = 8

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const CITY_KEYS = ['id', 'name', 'defaultTour', 'description', 'card']
export const CARD_KEYS = [
  'hook',
  'afterDark',
  'stops',
  'distanceKm',
  'distanceMi',
  'minutes',
  'image',
]
/** The one-line hook on a start-screen city card (FAT-214). */
export const MAX_CARD_HOOK_CHARS = 90
const REGISTRY_KEYS = ['schemaVersion', 'cities', 'offline']
const TOUR_KEYS = [
  'schemaVersion',
  'id',
  'city',
  'name',
  'description',
  'stops',
  'progress',
]
const STOP_KEYS = [
  'id',
  'name',
  'lat',
  'lon',
  'address',
  'viewpoint',
  'geofenceRadiusM',
  'narration',
  'legendLabel',
  'sources',
  'images',
  'lookFor',
  'discuss',
  'funFact',
  'quiz',
  'funFacts',
  'quizzes',
  'extraStory',
  'challenge',
]
const VIEWPOINT_KEYS = ['lat', 'lon', 'access', 'description']
const ROUTE_KEYS = ['type', 'features', 'metadata']
const FEATURE_KEYS = ['type', 'geometry', 'properties']
const GEOMETRY_KEYS = ['type', 'coordinates']
const ROUTE_METADATA_KEYS = [
  'schemaVersion',
  'city',
  'tour',
  'status',
  'note',
  'generatedAt',
  'stops',
  'maneuvers',
]
const MANEUVER_KEYS = ['from', 'to', 'instruction', 'distanceM', 'durationS']

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function isLatitude(value) {
  return isFiniteNumber(value) && value >= -90 && value <= 90
}

function isLongitude(value) {
  return isFiniteNumber(value) && value >= -180 && value <= 180
}

function isHttpUrl(value) {
  if (!isNonEmptyString(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function isCommonsWikimediaUrl(value) {
  if (!isNonEmptyString(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'commons.wikimedia.org'
  } catch {
    return false
  }
}

function checkAllowedKeys(value, allowed, path, errors) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      errors.push(`${path}: unknown field "${key}"`)
    }
  }
}

function equalStringArrays(left, right) {
  return (
    Array.isArray(left) &&
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  )
}

export function countWords(text) {
  if (typeof text !== 'string') return 0
  const words = text.trim().split(/\s+/).filter(Boolean)
  return words.length
}

export function calculateNarrationSeconds(narration) {
  const seconds = (countWords(narration) / NARRATION_WORDS_PER_MINUTE) * 60
  return Math.round(seconds * 10) / 10
}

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

export function validateSources(sources, path) {
  const errors = []

  if (sources === undefined) {
    errors.push(`${path}.sources: is required (at least one source URL)`)
    return errors
  }
  if (!Array.isArray(sources)) {
    errors.push(`${path}.sources: must be an array of source URLs`)
    return errors
  }

  if (sources.length < MIN_SOURCES) {
    errors.push(`${path}: must cite at least ${MIN_SOURCES} source`)
  }

  const seen = new Set()
  sources.forEach((source, index) => {
    const sourcePath = `${path}.sources[${index}]`
    if (!isHttpUrl(source)) {
      errors.push(`${sourcePath}: must be an absolute http(s) URL`)
      return
    }
    if (seen.has(source)) {
      errors.push(`${sourcePath}: duplicate source URL`)
    }
    seen.add(source)
  })

  return errors
}

export function validateViewpoint(viewpoint, path, stop) {
  const errors = []

  if (!isPlainObject(viewpoint)) {
    errors.push(`${path}: viewpoint must be an object`)
    return errors
  }

  checkAllowedKeys(viewpoint, VIEWPOINT_KEYS, path, errors)

  if (!isLatitude(viewpoint.lat)) {
    errors.push(`${path}.lat: must be a number between -90 and 90`)
  }
  if (!isLongitude(viewpoint.lon)) {
    errors.push(`${path}.lon: must be a number between -180 and 180`)
  }
  if (viewpoint.access !== VIEWPOINT_ACCESS) {
    errors.push(
      `${path}.access: must be "${VIEWPOINT_ACCESS}" (viewpoints may only be public sidewalks)`,
    )
  }
  if (!isNonEmptyString(viewpoint.description)) {
    errors.push(`${path}.description: must describe the public sidewalk position`)
  }

  if (
    isLatitude(viewpoint.lat) &&
    isLongitude(viewpoint.lon) &&
    isLatitude(stop.lat) &&
    isLongitude(stop.lon)
  ) {
    const distance = pointDistanceMeters(stop, viewpoint)
    if (distance > MAX_VIEWPOINT_DISTANCE_M) {
      errors.push(
        `${path}: is ${Math.round(distance)} m from the stop, which is more than the ${MAX_VIEWPOINT_DISTANCE_M} m limit`,
      )
    }
  }

  return errors
}

export function validateImages(images, path = 'images') {
  const errors = []

  if (images === undefined) return errors
  if (!Array.isArray(images)) {
    errors.push(`${path}: must be an array of image objects`)
    return errors
  }

  images.forEach((image, index) => {
    const imagePath = `${path}[${index}]`
    if (!isPlainObject(image)) {
      errors.push(`${imagePath}: must be an object`)
      return
    }
    checkAllowedKeys(image, IMAGE_KEYS, imagePath, errors)
    if (!isNonEmptyString(image.src)) {
      errors.push(`${imagePath}.src: must be a path relative to the tour folder`)
    }
    if (!isNonEmptyString(image.alt)) {
      errors.push(`${imagePath}.alt: must describe what is visible`)
    } else if (image.alt.length > MAX_IMAGE_ALT_CHARS) {
      errors.push(`${imagePath}.alt: must be at most ${MAX_IMAGE_ALT_CHARS} characters`)
    }
    if (!isNonEmptyString(image.credit)) {
      errors.push(`${imagePath}.credit: must name the author or photographer`)
    }
    if (!IMAGE_LICENSES.includes(image.license)) {
      errors.push(
        `${imagePath}.license: must be one of ${IMAGE_LICENSES.map((license) => `"${license}"`).join(', ')}`,
      )
    }
    if (!isCommonsWikimediaUrl(image.sourceUrl)) {
      errors.push(
        `${imagePath}.sourceUrl: must be an https URL of a commons.wikimedia.org file page`,
      )
    }
    if (image.caption !== undefined && typeof image.caption !== 'string') {
      errors.push(`${imagePath}.caption: must be a string`)
    }
  })

  return errors
}

function validateOptionalText(value, key, maxChars, path, errors) {
  if (value === undefined) return
  if (!isNonEmptyString(value)) {
    errors.push(`${path}.${key}: must be a non-empty string`)
    return
  }
  if (value.length > maxChars) {
    errors.push(`${path}.${key}: must be at most ${maxChars} characters`)
  }
}

export function validateFunFact(funFact, path = 'funFact') {
  const errors = []
  if (funFact === undefined) return errors
  if (!isPlainObject(funFact)) {
    errors.push(`${path}: must be an object`)
    return errors
  }
  checkAllowedKeys(funFact, FUN_FACT_KEYS, path, errors)
  if (!isNonEmptyString(funFact.text)) {
    errors.push(`${path}.text: must be a non-empty string`)
  } else if (funFact.text.length > MAX_FUN_FACT_TEXT_CHARS) {
    errors.push(`${path}.text: must be at most ${MAX_FUN_FACT_TEXT_CHARS} characters`)
  }
  if (!FUN_FACT_KINDS.includes(funFact.kind)) {
    errors.push(
      `${path}.kind: must be one of ${FUN_FACT_KINDS.map((kind) => `"${kind}"`).join(', ')}`,
    )
  }
  if (!isHttpUrl(funFact.sourceUrl)) {
    errors.push(`${path}.sourceUrl: must be an absolute http(s) URL`)
  }
  return errors
}

export function validateQuiz(quiz, path = 'quiz') {
  const errors = []
  if (quiz === undefined) return errors
  if (!isPlainObject(quiz)) {
    errors.push(`${path}: must be an object`)
    return errors
  }
  checkAllowedKeys(quiz, QUIZ_KEYS, path, errors)
  if (!isNonEmptyString(quiz.question)) {
    errors.push(`${path}.question: must be a non-empty string`)
  } else if (quiz.question.length > MAX_QUIZ_QUESTION_CHARS) {
    errors.push(`${path}.question: must be at most ${MAX_QUIZ_QUESTION_CHARS} characters`)
  }
  if (!Array.isArray(quiz.options)) {
    errors.push(`${path}.options: must be an array of answer options`)
  } else {
    if (
      quiz.options.length < MIN_QUIZ_OPTIONS ||
      quiz.options.length > MAX_QUIZ_OPTIONS
    ) {
      errors.push(
        `${path}.options: must contain ${MIN_QUIZ_OPTIONS}-${MAX_QUIZ_OPTIONS} options`,
      )
    }
    quiz.options.forEach((option, index) => {
      const optionPath = `${path}.options[${index}]`
      if (!isNonEmptyString(option)) {
        errors.push(`${optionPath}: must be a non-empty string`)
      } else if (option.length > MAX_QUIZ_OPTION_CHARS) {
        errors.push(`${optionPath}: must be at most ${MAX_QUIZ_OPTION_CHARS} characters`)
      }
    })
  }
  if (!Number.isInteger(quiz.answerIndex)) {
    errors.push(`${path}.answerIndex: must be an integer`)
  } else if (
    Array.isArray(quiz.options) &&
    (quiz.answerIndex < 0 || quiz.answerIndex >= quiz.options.length)
  ) {
    errors.push(`${path}.answerIndex: must point to one of the options`)
  }
  if (!isNonEmptyString(quiz.explanation)) {
    errors.push(`${path}.explanation: must be a non-empty string`)
  } else if (quiz.explanation.length > MAX_QUIZ_EXPLANATION_CHARS) {
    errors.push(
      `${path}.explanation: must be at most ${MAX_QUIZ_EXPLANATION_CHARS} characters`,
    )
  }
  return errors
}

export function validateFunFacts(funFacts, path = 'funFacts') {
  const errors = []
  if (funFacts === undefined) return errors
  if (!Array.isArray(funFacts)) {
    errors.push(`${path}: must be an array of fun fact objects`)
    return errors
  }
  if (funFacts.length > MAX_FUN_FACTS) {
    errors.push(`${path}: must contain at most ${MAX_FUN_FACTS} fun facts`)
  }
  funFacts.forEach((funFact, index) => {
    errors.push(...validateFunFact(funFact, `${path}[${index}]`))
  })
  return errors
}

export function validateQuizzes(quizzes, path = 'quizzes') {
  const errors = []
  if (quizzes === undefined) return errors
  if (!Array.isArray(quizzes)) {
    errors.push(`${path}: must be an array of quiz objects`)
    return errors
  }
  if (quizzes.length > MAX_QUIZZES) {
    errors.push(`${path}: must contain at most ${MAX_QUIZZES} quizzes`)
  }
  quizzes.forEach((quiz, index) => {
    errors.push(...validateQuiz(quiz, `${path}[${index}]`))
  })
  return errors
}

export function validateExtraStory(extraStory, path = 'extraStory') {
  const errors = []
  if (extraStory === undefined) return errors
  if (!isPlainObject(extraStory)) {
    errors.push(`${path}: must be an object`)
    return errors
  }
  checkAllowedKeys(extraStory, EXTRA_STORY_KEYS, path, errors)
  if (!isNonEmptyString(extraStory.text)) {
    errors.push(`${path}.text: must be a non-empty string`)
    return errors
  }
  if (/<\/?[a-z][^>]*>/i.test(extraStory.text)) {
    errors.push(`${path}.text: must be plain text without HTML markup`)
  }
  const words = countWords(extraStory.text)
  if (words < MIN_EXTRA_STORY_WORDS || words > MAX_EXTRA_STORY_WORDS) {
    errors.push(
      `${path}.text: must be ${MIN_EXTRA_STORY_WORDS}-${MAX_EXTRA_STORY_WORDS} words; got ${words}`,
    )
  }
  return errors
}

export function validateChallenge(challenge, path = 'challenge') {
  const errors = []
  if (challenge === undefined) return errors
  if (!isNonEmptyString(challenge)) {
    errors.push(`${path}: must be a non-empty string`)
    return errors
  }
  if (challenge.length > MAX_CHALLENGE_CHARS) {
    errors.push(`${path}: must be at most ${MAX_CHALLENGE_CHARS} characters`)
  }
  if (/<\/?[a-z][^>]*>/i.test(challenge)) {
    errors.push(`${path}: must be plain text without HTML markup`)
  }
  return errors
}

export function validateProgress(progress, path = 'tour.progress') {
  const errors = []
  if (progress === undefined) return errors
  if (!isPlainObject(progress)) {
    errors.push(`${path}: must be an object`)
    return errors
  }
  checkAllowedKeys(progress, PROGRESS_KEYS, path, errors)

  if (progress.rankLabels !== undefined) {
    if (!Array.isArray(progress.rankLabels)) {
      errors.push(`${path}.rankLabels: must be an array of label strings`)
    } else {
      if (progress.rankLabels.length === 0) {
        errors.push(`${path}.rankLabels: must contain at least one label`)
      }
      if (progress.rankLabels.length > MAX_RANKS) {
        errors.push(`${path}.rankLabels: must contain at most ${MAX_RANKS} labels`)
      }
      progress.rankLabels.forEach((label, index) => {
        if (!isNonEmptyString(label)) {
          errors.push(`${path}.rankLabels[${index}]: must be a non-empty string`)
        }
      })
    }
  }

  if (progress.rankThresholds !== undefined) {
    if (!Array.isArray(progress.rankThresholds)) {
      errors.push(`${path}.rankThresholds: must be an array of numbers`)
    } else {
      if (progress.rankThresholds.length === 0) {
        errors.push(`${path}.rankThresholds: must contain at least one cutoff`)
      }
      if (progress.rankThresholds.length > MAX_RANKS) {
        errors.push(`${path}.rankThresholds: must contain at most ${MAX_RANKS} cutoffs`)
      }
      progress.rankThresholds.forEach((threshold, index) => {
        if (!isFiniteNumber(threshold)) {
          errors.push(`${path}.rankThresholds[${index}]: must be a number`)
        } else if (threshold < 0) {
          errors.push(`${path}.rankThresholds[${index}]: must not be negative`)
        }
      })
      for (let index = 1; index < progress.rankThresholds.length; index++) {
        const previous = progress.rankThresholds[index - 1]
        const current = progress.rankThresholds[index]
        if (isFiniteNumber(previous) && isFiniteNumber(current) && current <= previous) {
          errors.push(`${path}.rankThresholds: must be strictly ascending`)
          break
        }
      }
    }
  }

  if (
    Array.isArray(progress.rankLabels) &&
    Array.isArray(progress.rankThresholds) &&
    progress.rankLabels.length !== progress.rankThresholds.length
  ) {
    errors.push(`${path}: rankLabels and rankThresholds must have the same length`)
  }

  return errors
}

export function validateStop(stop, path = 'stop') {
  const errors = []

  if (!isPlainObject(stop)) {
    return [`${path}: must be an object`]
  }

  checkAllowedKeys(stop, STOP_KEYS, path, errors)

  if (typeof stop.id !== 'string' || !ID_PATTERN.test(stop.id)) {
    errors.push(`${path}.id: must be kebab-case, e.g. "royal-street-ghosts"`)
  }
  if (!isNonEmptyString(stop.name) || stop.name.trim().length < 3) {
    errors.push(`${path}.name: must be at least 3 characters`)
  }
  if (!isLatitude(stop.lat)) {
    errors.push(`${path}.lat: must be a number between -90 and 90`)
  }
  if (!isLongitude(stop.lon)) {
    errors.push(`${path}.lon: must be a number between -180 and 180`)
  }
  if (!isNonEmptyString(stop.address)) {
    errors.push(`${path}.address: must be a non-empty street address`)
  }
  if (!isFiniteNumber(stop.geofenceRadiusM)) {
    errors.push(`${path}.geofenceRadiusM: must be a number`)
  } else if (stop.geofenceRadiusM <= 0 || stop.geofenceRadiusM > MAX_GEOFENCE_RADIUS_M) {
    errors.push(
      `${path}.geofenceRadiusM: must be greater than 0 and at most ${MAX_GEOFENCE_RADIUS_M}`,
    )
  }
  if (!isNonEmptyString(stop.narration)) {
    errors.push(`${path}.narration: must be a non-empty script`)
  } else {
    const seconds = calculateNarrationSeconds(stop.narration)
    if (seconds < NARRATION_MIN_SECONDS || seconds > NARRATION_MAX_SECONDS) {
      errors.push(
        `${path}.narration: must be ${NARRATION_MIN_SECONDS}-${NARRATION_MAX_SECONDS} seconds at ${NARRATION_WORDS_PER_MINUTE} wpm; got ${seconds}s (${countWords(stop.narration)} words)`,
      )
    }
  }
  if (stop.legendLabel !== undefined && !LEGEND_LABELS.includes(stop.legendLabel)) {
    errors.push(
      `${path}.legendLabel: must be one of ${LEGEND_LABELS.map((label) => `"${label}"`).join(', ')} so legend is never presented as fact; omit it when no legend is told at this stop`,
    )
  }
  errors.push(...validateSources(stop.sources, path))
  errors.push(...validateViewpoint(stop.viewpoint, `${path}.viewpoint`, stop))
  errors.push(...validateImages(stop.images, `${path}.images`))
  validateOptionalText(stop.lookFor, 'lookFor', MAX_LOOK_FOR_CHARS, path, errors)
  validateOptionalText(stop.discuss, 'discuss', MAX_DISCUSS_CHARS, path, errors)
  errors.push(...validateFunFact(stop.funFact, `${path}.funFact`))
  errors.push(...validateQuiz(stop.quiz, `${path}.quiz`))
  errors.push(...validateFunFacts(stop.funFacts, `${path}.funFacts`))
  errors.push(...validateQuizzes(stop.quizzes, `${path}.quizzes`))
  errors.push(...validateExtraStory(stop.extraStory, `${path}.extraStory`))
  errors.push(...validateChallenge(stop.challenge, `${path}.challenge`))

  if (stop.funFact !== undefined && stop.funFacts !== undefined) {
    errors.push(`${path}: use either "funFact" or "funFacts", not both`)
  }
  if (stop.quiz !== undefined && stop.quizzes !== undefined) {
    errors.push(`${path}: use either "quiz" or "quizzes", not both`)
  }

  return errors
}

/**
 * The geofence is centred on `stop.viewpoint` with radius `geofenceRadiusM`.
 * Fail when it reaches within MIN_GEOFENCE_CLEARANCE_M of the previous stop's
 * viewpoint (FAT-267).
 */
export function validateGeofenceClearance(previous, stop, path) {
  const errors = []
  const hasPoint = (point) =>
    isPlainObject(point) && isLatitude(point.lat) && isLongitude(point.lon)
  if (
    !isPlainObject(previous) ||
    !isPlainObject(stop) ||
    !hasPoint(previous.viewpoint) ||
    !hasPoint(stop.viewpoint) ||
    !isFiniteNumber(stop.geofenceRadiusM)
  ) {
    return errors
  }
  const gapM = pointDistanceMeters(previous.viewpoint, stop.viewpoint)
  if (gapM < stop.geofenceRadiusM + MIN_GEOFENCE_CLEARANCE_M) {
    errors.push(
      `${path}.geofenceRadiusM: the ${stop.geofenceRadiusM} m geofence (centred on the viewpoint) reaches within ${MIN_GEOFENCE_CLEARANCE_M} m of the previous stop's viewpoint ${Math.round(gapM)} m away, so narration would start before the walker leaves the previous stop; shrink the radius or move a viewpoint`,
    )
  }
  return errors
}

export function validateTour(tour, options = {}) {
  const errors = []
  const { expectedCityId, expectedTourId } = options

  if (!isPlainObject(tour)) {
    return ['tour: must be an object']
  }

  checkAllowedKeys(tour, TOUR_KEYS, 'tour', errors)

  errors.push(...validateProgress(tour.progress, 'tour.progress'))

  if (tour.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`tour.schemaVersion: must be ${SCHEMA_VERSION}`)
  }
  if (typeof tour.id !== 'string' || !ID_PATTERN.test(tour.id)) {
    errors.push('tour.id: must be kebab-case')
  }
  if (!isNonEmptyString(tour.city)) {
    errors.push('tour.city: must be a non-empty city id')
  }
  if (expectedCityId !== undefined && tour.city !== expectedCityId) {
    errors.push(`tour.city: must match registry city "${expectedCityId}"`)
  }
  if (expectedTourId !== undefined && tour.id !== expectedTourId) {
    errors.push(`tour.id: must match registry defaultTour "${expectedTourId}"`)
  }
  if (!isNonEmptyString(tour.name)) {
    errors.push('tour.name: must be a non-empty name')
  }
  if (!isNonEmptyString(tour.description)) {
    errors.push('tour.description: must be a non-empty description')
  }

  if (!Array.isArray(tour.stops)) {
    errors.push('tour.stops: must be an array')
    return errors
  }
  if (tour.stops.length < MIN_STOPS) {
    errors.push(`tour.stops: must contain at least ${MIN_STOPS} stops`)
  }

  const seenIds = new Set()
  tour.stops.forEach((stop, index) => {
    const path = `tour.stops[${index}]`
    errors.push(...validateStop(stop, path))
    errors.push(...validateGeofenceClearance(tour.stops[index - 1], stop, path))

    if (isPlainObject(stop) && typeof stop.id === 'string') {
      if (seenIds.has(stop.id)) {
        errors.push(`${path}.id: duplicate stop id "${stop.id}"`)
      }
      seenIds.add(stop.id)
    }
  })

  return errors
}

export function validateCityRegistry(registry) {
  const errors = []

  if (!isPlainObject(registry)) {
    return ['index.json: must be an object']
  }

  checkAllowedKeys(registry, REGISTRY_KEYS, 'index.json', errors)

  if (registry.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`index.json.schemaVersion: must be ${SCHEMA_VERSION}`)
  }
  if (!Array.isArray(registry.cities)) {
    errors.push('index.json.cities: must be an array')
    return errors
  }
  if (registry.cities.length === 0) {
    errors.push('index.json.cities: must contain at least one city')
  }

  const seenIds = new Set()
  registry.cities.forEach((city, index) => {
    const path = `index.json.cities[${index}]`
    if (!isPlainObject(city)) {
      errors.push(`${path}: must be an object`)
      return
    }

    checkAllowedKeys(city, CITY_KEYS, path, errors)

    if (typeof city.id !== 'string' || !ID_PATTERN.test(city.id)) {
      errors.push(`${path}.id: must be kebab-case`)
    } else {
      if (seenIds.has(city.id)) {
        errors.push(`${path}.id: duplicate city id "${city.id}"`)
      }
      seenIds.add(city.id)
    }
    if (!isNonEmptyString(city.name)) {
      errors.push(`${path}.name: must be a non-empty name`)
    }
    if (typeof city.defaultTour !== 'string' || !ID_PATTERN.test(city.defaultTour)) {
      errors.push(`${path}.defaultTour: must be a kebab-case tour id`)
    }
    if (!isNonEmptyString(city.description)) {
      errors.push(`${path}.description: must be a non-empty description`)
    }
    errors.push(...validateCityCard(city.card, `${path}.card`))
  })

  errors.push(...validateOfflineCities(registry.offline, seenIds))

  return errors
}

/**
 * FAT-240: ids of cities taken offline while their tour is re-checked. Old
 * links and remembered choices for these ids show a "temporarily offline"
 * notice instead of a tour. An offline id must not also be a live city.
 */
function validateOfflineCities(offline, liveIds) {
  if (offline === undefined) return []
  if (!Array.isArray(offline)) return ['index.json.offline: must be an array of city ids']
  const errors = []
  const seen = new Set()
  offline.forEach((id, index) => {
    const path = `index.json.offline[${index}]`
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
      errors.push(`${path}: must be a kebab-case city id`)
      return
    }
    if (seen.has(id)) errors.push(`${path}: duplicate offline city id "${id}"`)
    seen.add(id)
    if (liveIds.has(id)) {
      errors.push(`${path}: "${id}" is also a live city in index.json.cities`)
    }
  })
  return errors
}

/**
 * The start-screen city card (FAT-214): a hook, the walk numbers, and one
 * freely licensed photo. The numbers must match the tour and route; the build
 * checks that in validate-tours.mjs, which can read both files.
 */
export function validateCityCard(card, path = 'card') {
  const errors = []
  if (!isPlainObject(card)) {
    return [`${path}: must be an object with a hook, walk numbers and an image`]
  }
  checkAllowedKeys(card, CARD_KEYS, path, errors)
  if (!isNonEmptyString(card.hook)) {
    errors.push(`${path}.hook: must be a non-empty one-line hook`)
  } else if (card.hook.length > MAX_CARD_HOOK_CHARS) {
    errors.push(`${path}.hook: must be at most ${MAX_CARD_HOOK_CHARS} characters`)
  }
  if (card.afterDark !== undefined && typeof card.afterDark !== 'boolean') {
    errors.push(`${path}.afterDark: must be true or false when present`)
  }
  if (!Number.isInteger(card.stops) || card.stops < 1) {
    errors.push(`${path}.stops: must be a positive integer`)
  }
  for (const key of ['distanceKm', 'distanceMi', 'minutes']) {
    if (typeof card[key] !== 'number' || !Number.isFinite(card[key]) || card[key] <= 0) {
      errors.push(`${path}.${key}: must be a positive number`)
    }
  }
  if (card.image === undefined) {
    errors.push(`${path}.image: is required`)
  } else {
    errors.push(...validateImages([card.image], `${path}.image`))
  }
  return errors.map((error) => error.replace(`${path}.image[0]`, `${path}.image`))
}

export function validateRoute(route, options = {}) {
  const errors = []
  const { cityId, tour } = options
  const expectedStops = Array.isArray(tour?.stops)
    ? tour.stops.map((stop) => (isPlainObject(stop) ? stop.id : undefined))
    : []

  if (!isPlainObject(route)) {
    return ['route.geojson: must be an object']
  }

  checkAllowedKeys(route, ROUTE_KEYS, 'route.geojson', errors)

  if (route.type !== 'FeatureCollection') {
    errors.push('route.geojson.type: must be "FeatureCollection"')
  }
  if (!Array.isArray(route.features) || route.features.length === 0) {
    errors.push('route.geojson.features: must contain at least one LineString feature')
  } else {
    route.features.forEach((feature, index) => {
      const path = `route.geojson.features[${index}]`
      if (!isPlainObject(feature)) {
        errors.push(`${path}: must be an object`)
        return
      }

      checkAllowedKeys(feature, FEATURE_KEYS, path, errors)

      if (feature.type !== 'Feature') {
        errors.push(`${path}.type: must be "Feature"`)
      }
      if (!isPlainObject(feature.properties)) {
        errors.push(`${path}.properties: must be an object`)
      }

      if (!isPlainObject(feature.geometry)) {
        errors.push(`${path}.geometry: must be an object`)
        return
      }

      checkAllowedKeys(feature.geometry, GEOMETRY_KEYS, `${path}.geometry`, errors)

      if (feature.geometry.type !== 'LineString') {
        errors.push(`${path}.geometry.type: must be "LineString"`)
        return
      }
      if (
        !Array.isArray(feature.geometry.coordinates) ||
        feature.geometry.coordinates.length < 2
      ) {
        errors.push(`${path}.geometry.coordinates: must have at least two positions`)
        return
      }

      feature.geometry.coordinates.forEach((coordinate, coordinateIndex) => {
        const coordinatePath = `${path}.geometry.coordinates[${coordinateIndex}]`
        if (
          !Array.isArray(coordinate) ||
          coordinate.length !== 2 ||
          !isLongitude(coordinate[0]) ||
          !isLatitude(coordinate[1])
        ) {
          errors.push(`${coordinatePath}: must be [longitude, latitude]`)
        }
      })
    })
  }

  if (!isPlainObject(route.metadata)) {
    errors.push('route.geojson.metadata: must be an object')
    return errors
  }

  const metadata = route.metadata
  checkAllowedKeys(metadata, ROUTE_METADATA_KEYS, 'route.geojson.metadata', errors)

  if (metadata.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`route.geojson.metadata.schemaVersion: must be ${SCHEMA_VERSION}`)
  }
  if (metadata.city !== cityId) {
    errors.push(`route.geojson.metadata.city: must be "${cityId}"`)
  }
  if (metadata.tour !== tour?.id) {
    errors.push(`route.geojson.metadata.tour: must be "${tour?.id}"`)
  }
  if (!ROUTE_STATUSES.includes(metadata.status)) {
    errors.push(
      `route.geojson.metadata.status: must be one of ${ROUTE_STATUSES.map((status) => `"${status}"`).join(', ')}`,
    )
  }
  if (metadata.status === 'placeholder' && !isNonEmptyString(metadata.note)) {
    errors.push(
      'route.geojson.metadata.note: a placeholder route must explain what replaces it',
    )
  }
  if (
    !isNonEmptyString(metadata.generatedAt) ||
    Number.isNaN(Date.parse(metadata.generatedAt))
  ) {
    errors.push('route.geojson.metadata.generatedAt: must be an ISO-8601 timestamp')
  }
  if (!equalStringArrays(metadata.stops, expectedStops)) {
    errors.push('route.geojson.metadata.stops: must list the tour stop ids in tour order')
  }

  if (!Array.isArray(metadata.maneuvers)) {
    errors.push('route.geojson.metadata.maneuvers: must be an array')
    return errors
  }
  if (metadata.maneuvers.length !== Math.max(expectedStops.length - 1, 0)) {
    errors.push(
      `route.geojson.metadata.maneuvers: must contain one maneuver per leg (expected ${Math.max(expectedStops.length - 1, 0)})`,
    )
  }

  metadata.maneuvers.forEach((maneuver, index) => {
    const path = `route.geojson.metadata.maneuvers[${index}]`
    if (!isPlainObject(maneuver)) {
      errors.push(`${path}: must be an object`)
      return
    }

    checkAllowedKeys(maneuver, MANEUVER_KEYS, path, errors)

    const from = expectedStops[index]
    const to = expectedStops[index + 1]
    if (maneuver.from !== from) {
      errors.push(`${path}.from: must be "${from}"`)
    }
    if (maneuver.to !== to) {
      errors.push(`${path}.to: must be "${to}"`)
    }
    if (!isNonEmptyString(maneuver.instruction)) {
      errors.push(`${path}.instruction: must be a non-empty walking instruction`)
    }
    if (!isFiniteNumber(maneuver.distanceM) || maneuver.distanceM < 0) {
      errors.push(`${path}.distanceM: must be a non-negative number`)
    }
    if (!isFiniteNumber(maneuver.durationS) || maneuver.durationS < 0) {
      errors.push(`${path}.durationS: must be a non-negative number`)
    }
  })

  return errors
}
