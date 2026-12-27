/**
 * FAT-227 pre-recorded narrator: engine audio mode with a fake <audio>
 * element, plus the manifest/URL helpers.
 */
/// <reference types="node" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  DEFAULT_NARRATION_CONFIG,
  DRAMATIC_PAUSES,
  NARRATION_TIMING,
  NarrationEngine,
  VOICE_PREFERENCE_KEY,
  audioPlaybackRate,
  type NarrationAudio,
  type NarrationProblem,
} from './narration'
import {
  NARRATOR_VOICE_URI,
  cacheCityData,
  chooseAudioFormat,
  cityAudioUrls,
  cityDataUrls,
  prefersNarrator,
  stopAudioSource,
  type CityNarratorAudio,
} from './narratorAudio'
import type { TourStop } from '../types/tour'

class FakeAudio {
  src = ''
  currentTime = 0
  ended = false
  muted = false
  playbackRate = 1
  preservesPitch = false
  paused = true
  playCalls = 0
  pauseCalls = 0
  playResult: () => Promise<void> = () => Promise.resolve()
  onplaying: (() => void) | null = null
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play(): Promise<void> {
    this.playCalls += 1
    this.paused = false
    return this.playResult()
  }
  pause() {
    this.pauseCalls += 1
    this.paused = true
  }
  /** Simulate the file starting and finishing. */
  finish() {
    this.onplaying?.()
    this.currentTime = 3
    this.ended = true
    this.onended?.()
  }
}

let spoken: { text: string }[]
const fakeSynthesis = {
  speak(utterance: { text: string }) {
    spoken.push(utterance)
  },
  cancel() {},
  resume() {},
  getVoices: () => [{ name: 'Test Voice', lang: 'en-US', voiceURI: 'test' }],
  onvoiceschanged: null,
}
class FakeUtterance {
  text: string
  constructor(text: string) {
    this.text = text
  }
}

let store: Record<string, string>

beforeEach(() => {
  vi.useFakeTimers()
  spoken = []
  store = {}
  vi.stubGlobal('speechSynthesis', fakeSynthesis)
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const TEXT =
  'The first line of the story is long enough here. Then a second line that is also quite long. Short reveal.'

function makeEngine(element: FakeAudio, config = {}) {
  const audio: NarrationAudio = {
    urls: ['/a/0.webm', '/a/1.webm', '/a/2.webm'],
    title: 'Stop',
    album: 'Tour',
    element: element as unknown as HTMLAudioElement,
  }
  return new NarrationEngine(TEXT, config, audio)
}

describe('FAT-227 engine with recorded audio', () => {
  it('plays one file per sentence with the FAT-221 pauses, then ends', async () => {
    const element = new FakeAudio()
    const engine = makeEngine(element)
    const indices: number[] = []
    const onEnd = vi.fn()
    engine.setOnSentenceChange((i) => indices.push(i))
    engine.setOnEnd(onEnd)
    expect(engine.usesRecordedAudio()).toBe(true)

    engine.play()
    expect(element.src).toBe('/a/0.webm')
    element.finish()
    // Base pause between ordinary sentences: nothing plays until it elapses.
    expect(element.src).toBe('/a/0.webm')
    vi.advanceTimersByTime(NARRATION_TIMING.sentencePauseMs)
    expect(element.src).toBe('/a/1.webm')
    element.finish()
    // A short final sentence is a reveal: the pause is longer.
    vi.advanceTimersByTime(NARRATION_TIMING.sentencePauseMs)
    expect(element.src).toBe('/a/1.webm')
    vi.advanceTimersByTime(DRAMATIC_PAUSES.beforeRevealMs)
    expect(element.src).toBe('/a/2.webm')
    element.finish()

    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(indices).toEqual([0, 1, 1, 2, 2, 3])
    expect(spoken).toHaveLength(0)
  })

  it('maps the speed choice to playbackRate with pitch preserved', () => {
    const element = new FakeAudio()
    makeEngine(element, { rate: 1.0 }).play()
    expect(element.playbackRate).toBeCloseTo(1.0 / DEFAULT_NARRATION_CONFIG.rate)
    expect(element.preservesPitch).toBe(true)
    expect(audioPlaybackRate(DEFAULT_NARRATION_CONFIG.rate)).toBe(1)
  })

  it('pause keeps the position and play resumes the same file in place', () => {
    const element = new FakeAudio()
    const engine = makeEngine(element)
    engine.play()
    element.onplaying?.()
    element.currentTime = 1.5
    engine.pause()
    expect(element.paused).toBe(true)
    expect(engine.getState().isPaused).toBe(true)
    engine.play()
    expect(element.src).toBe('/a/0.webm')
    expect(element.currentTime).toBe(1.5)
    expect(element.paused).toBe(false)
  })

  it('jumps by sentence (transcript tap / previous / next)', () => {
    const element = new FakeAudio()
    const engine = makeEngine(element)
    engine.play()
    engine.goToSentence(2)
    expect(element.src).toBe('/a/2.webm')
    engine.previous()
    expect(element.src).toBe('/a/1.webm')
  })

  it('falls back to Web Speech from the same sentence when a file fails', () => {
    const element = new FakeAudio()
    const engine = makeEngine(element)
    const problems: NarrationProblem[] = []
    engine.setOnProblem((p) => problems.push(p))
    engine.play()
    element.finish()
    vi.advanceTimersByTime(NARRATION_TIMING.sentencePauseMs)
    element.onerror?.()
    expect(engine.usesRecordedAudio()).toBe(false)
    expect(spoken.map((u) => u.text)).toEqual([
      'Then a second line that is also quite long.',
    ])
    expect(engine.getState().currentSentenceIndex).toBe(1)
    expect(problems).toHaveLength(0)
  })

  it('falls back to Web Speech when a file never starts (watchdog)', () => {
    const element = new FakeAudio()
    const engine = makeEngine(element)
    engine.play()
    vi.advanceTimersByTime(NARRATION_TIMING.audioWatchdogMs)
    expect(engine.usesRecordedAudio()).toBe(false)
    expect(spoken.map((u) => u.text)).toEqual([
      'The first line of the story is long enough here.',
    ])
  })

  it('shows the blocked-audio banner when autoplay is not allowed', async () => {
    const element = new FakeAudio()
    element.playResult = () =>
      Promise.reject(new DOMException('blocked', 'NotAllowedError'))
    const engine = makeEngine(element)
    const problems: NarrationProblem[] = []
    engine.setOnProblem((p) => problems.push(p))
    engine.play()
    await vi.runOnlyPendingTimersAsync()
    expect(problems[0]?.kind).toBe('speech-error')
    expect(engine.getState().isPlaying).toBe(false)
    // Retry (a tap) plays the same sentence again.
    element.playResult = () => Promise.resolve()
    engine.retry()
    expect(element.playCalls).toBe(2)
    expect(engine.usesRecordedAudio()).toBe(true)
  })

  it('ignores audio that does not match the sentence count', () => {
    const element = new FakeAudio()
    const engine = new NarrationEngine(
      TEXT,
      {},
      {
        urls: ['/a/0.webm'],
        title: 'Stop',
        album: 'Tour',
        element: element as unknown as HTMLAudioElement,
      },
    )
    expect(engine.usesRecordedAudio()).toBe(false)
  })

  it('stop() releases the shared element', () => {
    const element = new FakeAudio()
    const engine = makeEngine(element)
    engine.play()
    engine.stop()
    expect(element.paused).toBe(true)
    expect(element.onended).toBeNull()
  })
})

const stop = {
  id: 'stop-a',
  name: 'Stop A',
  narration: TEXT,
  extraStory: { title: 'More', text: 'One more. Two more.' },
} as unknown as TourStop

const city: CityNarratorAudio = {
  cityId: 'test-city',
  format: 'm4a',
  manifest: {
    schemaVersion: 1,
    voice: {
      id: 'am_michael',
      engine: 'kokoro',
      model: 'am_michael',
      speed: 0.92,
      license: '',
    },
    formats: ['webm', 'm4a'],
    stops: { 'stop-a': { narration: ['a', 'b', 'c'], extraStory: ['d', 'e'] } },
  },
}

describe('FAT-227 narrator helpers', () => {
  it('picks the first format the browser can play', () => {
    expect(
      chooseAudioFormat(['webm', 'm4a'], (m) => (m.includes('webm') ? 'maybe' : '')),
    ).toBe('webm')
    expect(
      chooseAudioFormat(['webm', 'm4a'], (m) => (m.includes('mp4') ? 'probably' : '')),
    ).toBe('m4a')
    expect(chooseAudioFormat(['webm'], () => '')).toBeNull()
  })

  it('builds sentence URLs for both tracks', () => {
    expect(stopAudioSource(city, stop, 'narration', 'Tour')?.urls).toEqual([
      '/tours/test-city/audio/stop-a/0.m4a',
      '/tours/test-city/audio/stop-a/1.m4a',
      '/tours/test-city/audio/stop-a/2.m4a',
    ])
    expect(stopAudioSource(city, stop, 'extraStory', 'Tour')?.urls).toEqual([
      '/tours/test-city/audio/stop-a/extra-0.m4a',
      '/tours/test-city/audio/stop-a/extra-1.m4a',
    ])
    expect(cityAudioUrls(city)).toHaveLength(5)
    expect(cityDataUrls('test-city')).toEqual([
      '/tours/index.json',
      '/tours/test-city/tour.json',
      '/tours/test-city/route.geojson',
      '/tours/test-city/audio/manifest.json',
    ])
  })

  it('returns null when the recording does not cover the text', () => {
    const edited = { ...stop, narration: `${TEXT} A new sentence.` } as TourStop
    expect(stopAudioSource(city, edited, 'narration', 'Tour')).toBeNull()
    expect(stopAudioSource(null, stop, 'narration', 'Tour')).toBeNull()
  })

  it('defaults to the narrator until a device voice is chosen', () => {
    expect(prefersNarrator()).toBe(true)
    store[VOICE_PREFERENCE_KEY] = NARRATOR_VOICE_URI
    expect(prefersNarrator()).toBe(true)
    store[VOICE_PREFERENCE_KEY] = 'com.apple.voice.Ava'
    expect(prefersNarrator()).toBe(false)
  })
})

describe('cacheCityData (FAT-249)', () => {
  it('fetches every data file of the city and drains the bodies', async () => {
    const drained: string[] = []
    const fetchImpl = vi.fn(async (url: string) => ({
      ok: true,
      arrayBuffer: async () => {
        drained.push(url)
        return new ArrayBuffer(0)
      },
    })) as unknown as typeof fetch
    await cacheCityData('test-city', {}, fetchImpl)
    expect(drained).toEqual(cityDataUrls('test-city'))
  })

  it('keeps going past a failed file and stops when aborted', async () => {
    const seen: string[] = []
    const controller = new AbortController()
    const fetchImpl = vi.fn(async (url: string) => {
      seen.push(url)
      if (seen.length === 1) throw new TypeError('offline')
      if (seen.length === 2) controller.abort()
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }
    }) as unknown as typeof fetch
    await cacheCityData('test-city', { signal: controller.signal }, fetchImpl)
    expect(seen).toHaveLength(2)
  })
})
