import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { FunFact, Tour, TourStop } from '../types/tour'
import {
  coverCrop,
  fitLines,
  photoCredit,
  stopCardContent,
  stopCardFileName,
  stopHook,
} from './stopCard'

const fact = (text: string, kind: FunFact['kind'] = 'fact'): FunFact => ({
  text,
  kind,
  sourceUrl: 'https://example.org/source',
})

const baseStop: TourStop = {
  id: 'witch-house',
  name: 'The Witch House',
  address: '310 Essex St',
  lat: 42.52,
  lon: -70.9,
  viewpoint: {
    lat: 42.52,
    lon: -70.9,
    access: 'public-sidewalk',
    description: 'Sidewalk opposite',
  },
  geofenceRadiusM: 30,
  narration: 'Narration.',
  sources: ['https://example.org/source'],
}

describe('stopHook', () => {
  it('uses the first documented fact', () => {
    const stop = {
      ...baseStop,
      funFacts: [fact('A legend.', 'legend'), fact('Built in 1642.')],
    }
    expect(stopHook(stop)).toBe('Built in 1642.')
  })

  it('labels a legend so it is not passed off as fact', () => {
    expect(stopHook({ ...baseStop, funFact: fact('A ghost walks.', 'legend') })).toBe(
      'Legend: A ghost walks.',
    )
    expect(
      stopHook({
        ...baseStop,
        legendLabel: 'Local legend',
        funFact: fact('A ghost walks.', 'legend'),
      }),
    ).toBe('Local legend: A ghost walks.')
  })

  it('is null with no fun fact', () => {
    expect(stopHook(baseStop)).toBeNull()
  })
})

describe('stopCardContent', () => {
  const image = {
    src: 'images/witch-house-1.jpg',
    alt: 'A black house',
    credit: 'Jane Doe',
    license: 'CC-BY-SA-4.0' as const,
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:X.jpg',
  }

  it('has the stop, city, hook, photo and its credit', () => {
    const content = stopCardContent({
      stop: { ...baseStop, images: [image], funFact: fact('Built in 1642.') },
      stopNumber: 3,
      totalStops: 9,
      cityName: 'Salem, Massachusetts',
      site: 'hauntedsidewalks.com',
    })
    expect(content).toEqual({
      kicker: 'Stop 3 of 9 · Salem, Massachusetts',
      stopName: 'The Witch House',
      hook: 'Built in 1642.',
      credit: 'Photo: Jane Doe, CC BY-SA 4.0',
      site: 'hauntedsidewalks.com',
      image,
    })
  })

  it('has no photo or credit for a stop without images', () => {
    const content = stopCardContent({
      stop: baseStop,
      stopNumber: 1,
      totalStops: 9,
      cityName: 'Salem, Massachusetts',
      site: 'hauntedsidewalks.com',
    })
    expect(content.image).toBeNull()
    expect(content.credit).toBeNull()
  })

  it('formats public-domain credits', () => {
    expect(photoCredit({ ...image, license: 'PD' })).toBe(
      'Photo: Jane Doe, public domain',
    )
  })
})

describe('stopCardFileName', () => {
  it('names the JPEG after the city and stop', () => {
    expect(stopCardFileName('salem-ma', 'witch-house')).toBe(
      'haunted-sidewalks-salem-ma-witch-house.jpg',
    )
  })
})

describe('coverCrop', () => {
  const close = (
    got: { sx: number; sy: number; sw: number; sh: number },
    want: typeof got,
  ) => {
    for (const k of ['sx', 'sy', 'sw', 'sh'] as const) expect(got[k]).toBeCloseTo(want[k])
  }

  it('crops the sides of a wide photo', () => {
    close(coverCrop(2000, 1000, 1080, 1080), { sx: 500, sy: 0, sw: 1000, sh: 1000 })
  })

  it('crops the top and bottom of a tall photo', () => {
    close(coverCrop(1000, 3000, 1000, 1000), { sx: 0, sy: 1000, sw: 1000, sh: 1000 })
  })
})

describe('fitLines', () => {
  // Width of a string at a size: one unit per character per 10px.
  const measureAt = (size: number) => (s: string) => (s.length * size) / 10

  it('uses the largest size that fits', () => {
    const { size, lines } = fitLines(
      'The Witch House',
      100,
      3,
      { from: 100, to: 60, step: 10 },
      measureAt,
    )
    expect(size).toBe(100)
    expect(lines).toEqual(['The Witch', 'House'])
  })

  it('drops lines past the limit with an ellipsis at the smallest size', () => {
    const { size, lines } = fitLines(
      'one two three four five six',
      10,
      2,
      { from: 20, to: 10, step: 10 },
      measureAt,
    )
    expect(size).toBe(10)
    expect(lines).toHaveLength(2)
    expect(lines[1]?.endsWith('…')).toBe(true)
  })
})

describe('every live stop', () => {
  const toursDir = join(process.cwd(), 'public', 'tours')
  const tours: Tour[] = readdirSync(toursDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => {
      try {
        return [JSON.parse(readFileSync(join(toursDir, d.name, 'tour.json'), 'utf8'))]
      } catch {
        return []
      }
    })

  it('has a hook taken verbatim from its fun facts', () => {
    expect(tours.length).toBeGreaterThan(0)
    for (const tour of tours) {
      for (const stop of tour.stops) {
        const hook = stopHook(stop)
        expect(hook, `${tour.id}/${stop.id}`).not.toBeNull()
        const texts = [stop.funFact, ...(stop.funFacts ?? [])].map((f) => f?.text.trim())
        expect(
          texts.some((t) => t && hook?.endsWith(t)),
          `${tour.id}/${stop.id}`,
        ).toBe(true)
      }
    }
  })
})
