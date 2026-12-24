/**
 * FAT-214: "Hear a sample" text selection and playback sequencing, driven
 * with a fake speech engine (no DOM, no real speechSynthesis).
 */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { CityRegistry, Tour } from '../types/tour'
import {
  SAMPLE_MAX_WORDS,
  SAMPLE_MIN_WORDS,
  SAMPLE_SILENT_MESSAGE,
  narrationSample,
  playSample,
  type SpeechEngine,
} from './sample'

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T
}

const REGISTRY = readJson<CityRegistry>('../../public/tours/index.json')

function tourWithNarration(narration: string): Tour {
  const base = readJson<Tour>('../../public/tours/new-orleans-fq/tour.json')
  return { ...base, stops: [{ ...base.stops[0], narration }, ...base.stops.slice(1)] }
}

const words = (n: number, end = '.') =>
  Array.from({ length: n }, (_, i) => `w${i}`).join(' ') + end

describe('narrationSample', () => {
  it('gives every shipped city a sample from stop 1 of a sensible length', () => {
    for (const city of REGISTRY.cities) {
      const tour = readJson<Tour>(`../../public/tours/${city.id}/tour.json`)
      const sample = narrationSample(tour)
      expect(sample, city.id).not.toBeNull()
      expect(sample!.stopName).toBe(tour.stops[0].name)
      expect(tour.stops[0].narration).toContain(sample!.sentences[0])
      expect(sample!.words, city.id).toBeGreaterThanOrEqual(15)
      expect(sample!.seconds, city.id).toBeLessThanOrEqual(45)
    }
  })

  it('takes whole sentences until it reaches the minimum length', () => {
    const tour = tourWithNarration(`${words(20)} ${words(20)} ${words(20)} ${words(20)}`)
    const sample = narrationSample(tour)!
    expect(sample.sentences).toHaveLength(2)
    expect(sample.words).toBe(40)
    expect(sample.words).toBeGreaterThanOrEqual(SAMPLE_MIN_WORDS)
  })

  it('never adds a sentence that would pass the maximum', () => {
    const tour = tourWithNarration(`${words(30)} ${words(60)} ${words(10)}`)
    const sample = narrationSample(tour)!
    expect(sample.sentences).toHaveLength(1)
    expect(sample.words).toBeLessThanOrEqual(SAMPLE_MAX_WORDS)
  })

  it('skips an opening stage direction when the stop has more to say', () => {
    const tour = tourWithNarration(
      `You are standing on the public sidewalk. ${words(40)} ${words(5)}`,
    )
    expect(narrationSample(tour)!.text.startsWith('You are standing')).toBe(false)
  })

  it('returns null for a tour without stops', () => {
    const tour = { ...tourWithNarration('x.'), stops: [] }
    expect(narrationSample(tour)).toBeNull()
  })
})

type FakeUtterance = {
  text: string
  rate?: number
  lang?: string
  voice?: unknown
  onstart?: () => void
  onend?: () => void
  onerror?: (event: { error: string }) => void
}

function fakeEngine(initiallySpeaking = false) {
  const spoken: FakeUtterance[] = []
  const engine = {
    speaking: initiallySpeaking,
    pending: false,
    speak: vi.fn((u: FakeUtterance) => {
      spoken.push(u)
    }),
    cancel: vi.fn(() => {
      engine.speaking = false
    }),
  }
  return { engine, spoken }
}

function start(
  engine: ReturnType<typeof fakeEngine>['engine'],
  sentences = ['First sentence.', 'Second sentence.'],
) {
  const onStart = vi.fn()
  const onEnd = vi.fn()
  const onError = vi.fn()
  const stop = playSample(sentences, {
    synth: engine as unknown as SpeechEngine,
    voice: null,
    rate: 0.9,
    makeUtterance: (text) => ({ text }) as unknown as SpeechSynthesisUtterance,
    onStart,
    onEnd,
    onError,
  })
  return { stop, onStart, onEnd, onError }
}

describe('playSample', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('speaks every sentence in order, synchronously inside the tap', () => {
    const { engine, spoken } = fakeEngine()
    start(engine)
    expect(spoken.map((u) => u.text)).toEqual(['First sentence.', 'Second sentence.'])
    expect(spoken[0].rate).toBe(0.9)
    expect(spoken[0].lang).toBe('en-US')
    expect(engine.cancel).not.toHaveBeenCalled()
  })

  it('reports start once and end after the last sentence', () => {
    const { engine, spoken } = fakeEngine()
    const { onStart, onEnd, onError } = start(engine)
    spoken[0].onstart!()
    spoken[1].onstart?.()
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(spoken[0].onend).toBeUndefined()
    spoken[1].onend!()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(onError).not.toHaveBeenCalled()
  })

  it('stop() cancels speech and fires no further callbacks', () => {
    const { engine, spoken } = fakeEngine()
    const { stop, onEnd, onError } = start(engine)
    spoken[0].onstart!()
    stop()
    expect(engine.cancel).toHaveBeenCalledTimes(1)
    spoken[0].onerror!({ error: 'interrupted' })
    spoken[1].onend?.()
    expect(onEnd).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('treats an outside cancel (e.g. Start Tour) as a quiet end', () => {
    const { engine, spoken } = fakeEngine()
    const { onEnd, onError } = start(engine)
    spoken[0].onstart!()
    spoken[0].onerror!({ error: 'canceled' })
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
  })

  it('reports a real speech error in plain language', () => {
    const { engine, spoken } = fakeEngine()
    const { onError, onEnd } = start(engine)
    spoken[0].onerror!({ error: 'not-allowed' })
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('silent mode'))
    expect(engine.cancel).toHaveBeenCalled()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('reports silence when no audio starts in time', () => {
    const { engine } = fakeEngine()
    const { onError } = start(engine)
    vi.advanceTimersByTime(6000)
    expect(onError).toHaveBeenCalledWith(SAMPLE_SILENT_MESSAGE)
  })

  it('cancels other speech first and waits a beat before speaking', () => {
    const { engine, spoken } = fakeEngine(true)
    start(engine)
    expect(engine.cancel).toHaveBeenCalledTimes(1)
    expect(spoken).toHaveLength(0)
    vi.advanceTimersByTime(100)
    expect(spoken).toHaveLength(2)
  })

  it('splits a long sentence into speakable chunks', () => {
    const { engine, spoken } = fakeEngine()
    const long = `${'a'.repeat(120)}, ${'b'.repeat(120)}.`
    start(engine, [long])
    expect(spoken.length).toBeGreaterThan(1)
  })
})
