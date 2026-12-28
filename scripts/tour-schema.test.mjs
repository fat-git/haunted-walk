import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  calculateNarrationSeconds,
  LEGEND_LABELS,
  MAX_CARD_HOOK_CHARS,
  pointDistanceMeters,
  validateCityCard,
  validateCityRegistry,
  validateImages,
  validateProgress,
  validateRoute,
  validateTour,
} from './tour-schema.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function readJson(path) {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf8'))
}

const registry = readJson('public/tours/index.json')
const tour = readJson('public/tours/new-orleans-fq/tour.json')
const route = readJson('public/tours/new-orleans-fq/route.geojson')
const city = registry.cities[0]
const tourOptions = {
  expectedCityId: city.id,
  expectedTourId: city.defaultTour,
}

function clone(value) {
  return structuredClone(value)
}

describe('shipped tour data', () => {
  it('has a valid city registry', () => {
    expect(validateCityRegistry(registry)).toEqual([])
  })

  it('has a valid tour with 8-12 stops', () => {
    expect(validateTour(tour, tourOptions)).toEqual([])
    expect(tour.stops.length).toBeGreaterThanOrEqual(8)
    expect(tour.stops.length).toBeLessThanOrEqual(12)
  })

  it('has a valid route shape whose stops match the tour order', () => {
    expect(validateRoute(route, { cityId: city.id, tour })).toEqual([])
  })
})

describe('narration length', () => {
  it('maps 150 words to 60 seconds and 300 words to 120 seconds', () => {
    const words = (count) => Array.from({ length: count }, () => 'word').join(' ')
    expect(calculateNarrationSeconds(words(150))).toBe(60)
    expect(calculateNarrationSeconds(words(300))).toBe(120)
  })
})

describe('required stop data', () => {
  it('rejects a stop with no sources', () => {
    const broken = clone(tour)
    delete broken.stops[0].sources

    const errors = validateTour(broken, tourOptions)

    expect(errors.some((error) => error.includes('sources'))).toBe(true)
  })

  it('rejects a stop with missing coordinates', () => {
    const broken = clone(tour)
    delete broken.stops[0].lat
    delete broken.stops[0].lon

    const errors = validateTour(broken, tourOptions)

    expect(errors).toContain('tour.stops[0].lat: must be a number between -90 and 90')
    expect(errors).toContain('tour.stops[0].lon: must be a number between -180 and 180')
  })

  it('rejects a stop whose legend is labelled as fact', () => {
    const broken = clone(tour)
    broken.stops[0].legendLabel = 'Fact'

    const errors = validateTour(broken, tourOptions)

    expect(errors.some((error) => error.includes('legendLabel'))).toBe(true)
  })

  it('rejects a viewpoint that is not a public sidewalk', () => {
    const broken = clone(tour)
    broken.stops[0].viewpoint.access = 'private-property'

    const errors = validateTour(broken, tourOptions)

    expect(errors.some((error) => error.includes('public sidewalks'))).toBe(true)
  })

  it('rejects a narration outside 60-120 seconds', () => {
    const broken = clone(tour)
    broken.stops[0].narration = 'Too short to be a stop.'

    const errors = validateTour(broken, tourOptions)

    expect(errors.some((error) => error.includes('narration'))).toBe(true)
  })
})

describe('geofence clearance (FAT-267)', () => {
  it('passes the shipped New Orleans spacing', () => {
    expect(validateTour(tour, tourOptions).filter((e) => e.includes('geofence'))).toEqual(
      [],
    )
  })

  it('rejects a geofence that reaches the previous stop viewpoint', () => {
    const broken = clone(tour)
    const gapM = pointDistanceMeters(broken.stops[0].viewpoint, broken.stops[1].viewpoint)
    broken.stops[1].geofenceRadiusM = Math.ceil(gapM)

    const errors = validateTour(broken, tourOptions)

    expect(
      errors.some(
        (error) =>
          error.startsWith('tour.stops[1].geofenceRadiusM:') &&
          error.includes("previous stop's viewpoint"),
      ),
    ).toBe(true)
  })

  it('measures from the viewpoint, not the landmark', () => {
    const broken = clone(tour)
    // Landmark coordinates far from everything; the viewpoint is unchanged.
    broken.stops[1].lat = broken.stops[0].viewpoint.lat
    broken.stops[1].lon = broken.stops[0].viewpoint.lon

    const errors = validateTour(broken, tourOptions)

    expect(errors.some((error) => error.includes("previous stop's viewpoint"))).toBe(
      false,
    )
  })
})

describe('legendLabel', () => {
  it('accepts a present valid label', () => {
    const mutated = clone(tour)
    mutated.stops[0].legendLabel = 'Local legend'

    const errors = validateTour(mutated, tourOptions)

    expect(errors).toEqual([])
  })

  it('rejects a present invalid label', () => {
    const mutated = clone(tour)
    mutated.stops[0].legendLabel = 'Fact'

    const errors = validateTour(mutated, tourOptions)

    expect(errors.some((error) => error.includes('legendLabel'))).toBe(true)
  })

  it('accepts an absent label (history-only stop, no legend told)', () => {
    const mutated = clone(tour)
    delete mutated.stops[0].legendLabel

    const errors = validateTour(mutated, tourOptions)

    expect(errors).toEqual([])
  })

  it('mutation-check: every invalid present label fails', () => {
    const invalid = ['', 'fact', 'LEGEND', 'local legend', 'legendary', null, 7, true]

    for (const value of invalid) {
      const mutated = clone(tour)
      mutated.stops[0].legendLabel = value

      const errors = validateTour(mutated, tourOptions)

      expect(
        errors.some((error) => error.includes('legendLabel')),
        `expected legendLabel=${JSON.stringify(value)} to fail`,
      ).toBe(true)
    }
  })

  it('mutation-check: each valid present label passes', () => {
    for (const value of LEGEND_LABELS) {
      const mutated = clone(tour)
      mutated.stops[0].legendLabel = value

      const errors = validateTour(mutated, tourOptions)

      expect(errors).toEqual([])
    }
  })
})

describe('route contract', () => {
  it('rejects a route whose stop order does not match the tour', () => {
    const broken = clone(route)
    broken.metadata.stops.reverse()

    const errors = validateRoute(broken, { cityId: city.id, tour })

    expect(errors.some((error) => error.includes('tour stop ids in tour order'))).toBe(
      true,
    )
  })

  it('rejects a placeholder route without an explanatory note', () => {
    const broken = clone(route)
    broken.metadata.status = 'placeholder'
    delete broken.metadata.note

    const errors = validateRoute(broken, { cityId: city.id, tour })

    expect(errors.some((error) => error.includes('placeholder route must explain'))).toBe(
      true,
    )
  })
})

describe('stop images', () => {
  const validImage = {
    src: 'images/st-louis-cemetery-no-1-1.jpg',
    alt: 'Whitewashed above-ground tombs behind the cemetery wall.',
    credit: 'Jean Example',
    license: 'CC-BY-4.0',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
  }

  function stopWith(images) {
    const broken = clone(tour)
    broken.stops[0] = { ...tour.stops[0], images }
    return broken
  }

  it('accepts a stop with no images (images are optional)', () => {
    expect(validateImages(undefined)).toEqual([])
    expect(validateTour(stopWith(undefined), tourOptions)).toEqual([])
  })

  it('accepts a fully valid image', () => {
    expect(validateImages([validImage])).toEqual([])
    expect(validateTour(stopWith([validImage]), tourOptions)).toEqual([])
  })

  it('rejects images that is not an array', () => {
    const errors = validateImages('not-an-array')
    expect(errors.some((error) => error.includes('must be an array'))).toBe(true)
  })

  it('rejects an image with a missing src', () => {
    const errors = validateTour(stopWith([{ ...validImage, src: '' }]), tourOptions)
    expect(errors.some((error) => error.includes('src'))).toBe(true)
  })

  it('rejects an image with missing alt', () => {
    const errors = validateTour(stopWith([{ ...validImage, alt: '' }]), tourOptions)
    expect(errors.some((error) => error.includes('alt'))).toBe(true)
  })

  it('rejects an image with alt over 160 characters', () => {
    const errors = validateTour(
      stopWith([{ ...validImage, alt: 'x'.repeat(161) }]),
      tourOptions,
    )
    expect(errors.some((error) => error.includes('160 characters'))).toBe(true)
  })

  it('accepts alt at exactly 160 characters', () => {
    expect(validateImages([{ ...validImage, alt: 'x'.repeat(160) }])).toEqual([])
  })

  it('rejects an image with missing credit', () => {
    const errors = validateTour(stopWith([{ ...validImage, credit: '' }]), tourOptions)
    expect(errors.some((error) => error.includes('credit'))).toBe(true)
  })

  it('rejects an image with a license outside the enum', () => {
    const errors = validateTour(
      stopWith([{ ...validImage, license: 'All Rights Reserved' }]),
      tourOptions,
    )
    expect(errors.some((error) => error.includes('license'))).toBe(true)
  })

  it.each(['CC0', 'PD', 'CC-BY-2.0', 'CC-BY-SA-4.0'])('accepts license %s', (license) => {
    expect(validateImages([{ ...validImage, license }])).toEqual([])
  })

  it('rejects a sourceUrl that is not https', () => {
    const errors = validateTour(
      stopWith([
        {
          ...validImage,
          sourceUrl: 'http://commons.wikimedia.org/wiki/File:Example.jpg',
        },
      ]),
      tourOptions,
    )
    expect(errors.some((error) => error.includes('sourceUrl'))).toBe(true)
  })

  it('rejects a sourceUrl that is not on commons.wikimedia.org', () => {
    const errors = validateTour(
      stopWith([
        { ...validImage, sourceUrl: 'https://en.wikipedia.org/wiki/File:Example.jpg' },
      ]),
      tourOptions,
    )
    expect(errors.some((error) => error.includes('sourceUrl'))).toBe(true)
  })

  it('rejects an image with an unknown field', () => {
    const errors = validateTour(stopWith([{ ...validImage, foo: 'bar' }]), tourOptions)
    expect(errors.some((error) => error.includes('unknown field'))).toBe(true)
  })
})

describe('stop engagement fields', () => {
  function stopWithEngagement(patch) {
    const broken = clone(tour)
    broken.stops[0] = { ...broken.stops[0], ...patch }
    return broken
  }

  it('accepts optional engagement fields when omitted', () => {
    expect(validateTour(tour, tourOptions)).toEqual([])
  })

  it('accepts valid lookFor, discuss, funFacts and quizzes', () => {
    const enriched = stopWithEngagement({
      lookFor: 'Notice the ironwork and plaques from the sidewalk.',
      discuss: 'What details make this story feel local?',
      funFacts: [
        {
          text: 'The site changed uses over time.',
          kind: 'fact',
          sourceUrl: 'https://example.org/fun-fact',
        },
      ],
      quizzes: [
        {
          question: 'Which view is this from?',
          options: ['Public sidewalk', 'Inside', 'Rooftop'],
          answerIndex: 0,
          explanation: 'Tours stay on public sidewalks.',
        },
      ],
    })
    expect(validateTour(enriched, tourOptions)).toEqual([])
  })

  it('rejects lookFor and discuss over length limits', () => {
    expect(
      validateTour(stopWithEngagement({ lookFor: 'x'.repeat(281) }), tourOptions).some(
        (e) => e.includes('lookFor'),
      ),
    ).toBe(true)
    expect(
      validateTour(stopWithEngagement({ discuss: 'x'.repeat(281) }), tourOptions).some(
        (e) => e.includes('discuss'),
      ),
    ).toBe(true)
  })

  it('requires funFacts sourceUrl and validates kind/text', () => {
    expect(
      validateTour(
        stopWithEngagement({
          funFacts: [{ text: 'A fact', kind: 'fact' }],
        }),
        tourOptions,
      ).some((e) => e.includes('sourceUrl')),
    ).toBe(true)
    expect(
      validateTour(
        stopWithEngagement({
          funFacts: [
            { text: 'A fact', kind: 'rumor', sourceUrl: 'https://example.org/f' },
          ],
        }),
        tourOptions,
      ).some((e) => e.includes('kind')),
    ).toBe(true)
  })

  it('validates quiz shape and bounds', () => {
    expect(
      validateTour(
        stopWithEngagement({
          quizzes: [{ question: 'Q?', options: ['A'], answerIndex: 0, explanation: 'E' }],
        }),
        tourOptions,
      ).some((e) => e.includes('options')),
    ).toBe(true)
    expect(
      validateTour(
        stopWithEngagement({
          quizzes: [
            { question: 'Q?', options: ['A', 'B'], answerIndex: 3, explanation: 'E' },
          ],
        }),
        tourOptions,
      ).some((e) => e.includes('answerIndex')),
    ).toBe(true)
  })

  it('rejects unknown engagement fields', () => {
    expect(
      validateTour(stopWithEngagement({ trivia: 'nope' }), tourOptions).some((e) =>
        e.includes('unknown field'),
      ),
    ).toBe(true)
  })
})

describe('tour progress config', () => {
  const validProgress = {
    rankLabels: [
      'Fledgling ghost hunter',
      'Ghost seeker',
      'Spirit walker',
      'Haunt master',
    ],
    rankThresholds: [0, 3, 6, 10],
  }

  function tourWithProgress(progress) {
    const mutated = clone(tour)
    mutated.progress = progress
    return mutated
  }

  it('accepts the documented progress override', () => {
    expect(validateTour(tourWithProgress(validProgress), tourOptions)).toEqual([])
    expect(validateProgress(validProgress)).toEqual([])
  })

  it('accepts a tour with no progress field (built-in defaults)', () => {
    const mutated = clone(tour)
    delete mutated.progress
    expect(validateTour(mutated, tourOptions)).toEqual([])
    expect(validateProgress(undefined)).toEqual([])
  })

  it('rejects a non-object progress value', () => {
    expect(
      validateTour(tourWithProgress('Haunt master'), tourOptions).some((e) =>
        e.includes('must be an object'),
      ),
    ).toBe(true)
  })

  it('rejects unknown fields inside progress', () => {
    expect(
      validateTour(
        tourWithProgress({ ...validProgress, rankPoints: true }),
        tourOptions,
      ).some((e) => e.includes('unknown field')),
    ).toBe(true)
  })

  it('rejects rankLabels that is not an array of non-empty strings', () => {
    expect(
      validateProgress({ rankLabels: 'Ghost seeker' }).some((e) =>
        e.includes('must be an array'),
      ),
    ).toBe(true)
    expect(
      validateProgress({ rankLabels: ['Ghost seeker', ''] }).some((e) =>
        e.includes('non-empty string'),
      ),
    ).toBe(true)
    expect(
      validateProgress({ rankLabels: [] }).some((e) => e.includes('at least one label')),
    ).toBe(true)
  })

  it('rejects rankThresholds that is not strictly ascending non-negative numbers', () => {
    expect(
      validateProgress({ rankThresholds: [10, 6, 3, 0] }).some((e) =>
        e.includes('strictly ascending'),
      ),
    ).toBe(true)
    expect(
      validateProgress({ rankThresholds: [0, 3, 3, 10] }).some((e) =>
        e.includes('strictly ascending'),
      ),
    ).toBe(true)
    expect(
      validateProgress({ rankThresholds: [0, -1, 6, 10] }).some((e) =>
        e.includes('not be negative'),
      ),
    ).toBe(true)
    expect(
      validateProgress({ rankThresholds: [0, '3', 6, 10] }).some((e) =>
        e.includes('must be a number'),
      ),
    ).toBe(true)
  })

  it('rejects rankLabels and rankThresholds of different lengths', () => {
    expect(
      validateTour(
        tourWithProgress({ rankLabels: ['A', 'B'], rankThresholds: [0, 3, 6] }),
        tourOptions,
      ).some((e) => e.includes('same length')),
    ).toBe(true)
  })
})

describe('city card (FAT-214)', () => {
  const withCard = (card) => {
    const copy = clone(registry)
    copy.cities[0].card = card
    return validateCityRegistry(copy)
  }

  it('every shipped city has a valid card', () => {
    for (const shipped of registry.cities) {
      expect(validateCityCard(shipped.card, shipped.id)).toEqual([])
    }
  })

  it('requires a card on every city', () => {
    expect(withCard(undefined).join('\n')).toContain('cities[0].card: must be an object')
  })

  it('rejects a missing or overlong hook', () => {
    const card = clone(city.card)
    card.hook = ''
    expect(withCard(card).join('\n')).toContain('.card.hook: must be a non-empty')
    card.hook = 'x'.repeat(MAX_CARD_HOOK_CHARS + 1)
    expect(withCard(card).join('\n')).toContain(
      `.card.hook: must be at most ${MAX_CARD_HOOK_CHARS} characters`,
    )
  })

  it('rejects bad walk numbers and a non-boolean afterDark', () => {
    const card = clone(city.card)
    card.stops = 0
    card.minutes = -5
    card.afterDark = 'yes'
    const errors = withCard(card).join('\n')
    expect(errors).toContain('.card.stops: must be a positive integer')
    expect(errors).toContain('.card.minutes: must be a positive number')
    expect(errors).toContain('.card.afterDark: must be true or false')
  })

  it('applies the stop-image license and attribution rules to the photo', () => {
    const card = clone(city.card)
    card.image.license = 'CC-BY-NC-4.0'
    card.image.sourceUrl = 'https://example.com/photo.jpg'
    const errors = withCard(card).join('\n')
    expect(errors).toContain('.card.image.license: must be one of')
    expect(errors).toContain('.card.image.sourceUrl: must be an https URL')
    delete card.image
    expect(withCard(card).join('\n')).toContain('.card.image: is required')
  })

  it('rejects unknown card keys', () => {
    const card = clone(city.card)
    card.rating = 5
    expect(withCard(card).join('\n')).toContain('rating')
  })
})

describe('offline cities (FAT-240)', () => {
  const withOffline = (offline) => {
    const copy = clone(registry)
    copy.offline = offline
    return validateCityRegistry(copy)
  }

  it('accepts a list of kebab-case ids that are not live cities', () => {
    expect(withOffline(['savannah-ga', 'retired-example-city'])).toEqual([])
    expect(withOffline(undefined)).toEqual([])
  })

  it('rejects a non-array, a bad id and a duplicate', () => {
    expect(withOffline('salem-ma').join('\n')).toContain(
      'index.json.offline: must be an array',
    )
    expect(withOffline(['Salem MA']).join('\n')).toContain(
      'offline[0]: must be a kebab-case',
    )
    expect(withOffline(['salem-ma', 'salem-ma']).join('\n')).toContain(
      'duplicate offline',
    )
  })

  it('rejects an id that is also a live city', () => {
    expect(withOffline([registry.cities[0].id]).join('\n')).toContain(
      'is also a live city',
    )
  })
})
