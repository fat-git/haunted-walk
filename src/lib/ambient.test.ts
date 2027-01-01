import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AMBIENT_DUCKED_VOLUME,
  AMBIENT_PREFERENCE_KEY,
  AMBIENT_VOLUME,
  AmbientPlayer,
  ambientTarget,
  ambientUrl,
  loadAmbientPreference,
  saveAmbientPreference,
} from './ambient'

/** Minimal <audio>. `fixedVolume` mimics iOS Safari, which ignores volume. */
function fakeAudioClass(options: { fixedVolume?: boolean; canPlay?: string[] } = {}) {
  const canPlay = options.canPlay ?? ['webm', 'm4a']
  const created: FakeAudio[] = []
  class FakeAudio {
    loop = false
    preload = ''
    paused = true
    src = ''
    playCalls = 0
    private vol = 1
    constructor() {
      created.push(this)
    }
    get volume() {
      return this.vol
    }
    set volume(v: number) {
      if (!options.fixedVolume) this.vol = v
    }
    canPlayType(mime: string) {
      if (mime.includes('webm')) return canPlay.includes('webm') ? 'probably' : ''
      if (mime.includes('mp4')) return canPlay.includes('m4a') ? 'probably' : ''
      return ''
    }
    play() {
      this.playCalls += 1
      this.paused = false
      return Promise.resolve()
    }
    pause() {
      this.paused = true
    }
    removeAttribute(name: string) {
      if (name === 'src') this.src = ''
    }
    load() {}
  }
  return { FakeAudio, created }
}

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  }
}

describe('ambientTarget', () => {
  const base = {
    enabled: true,
    walking: true,
    narrating: false,
    volumeControllable: true,
  }

  it('is off unless the walker turned it on', () => {
    expect(ambientTarget({ ...base, enabled: false })).toBe('off')
  })

  it('is off when no walk is in progress (paused, finished or not started)', () => {
    expect(ambientTarget({ ...base, walking: false })).toBe('off')
  })

  it('plays between stops', () => {
    expect(ambientTarget(base)).toBe('full')
  })

  it('ducks under narration where volume can be set', () => {
    expect(ambientTarget({ ...base, narrating: true })).toBe('ducked')
  })

  it('pauses under narration where volume cannot be set (iOS)', () => {
    expect(ambientTarget({ ...base, narrating: true, volumeControllable: false })).toBe(
      'off',
    )
  })

  it('ducks well below its normal level', () => {
    expect(AMBIENT_DUCKED_VOLUME).toBeLessThanOrEqual(AMBIENT_VOLUME / 4)
  })
})

describe('ambient preference', () => {
  let storage: ReturnType<typeof fakeStorage>
  beforeEach(() => {
    storage = fakeStorage()
    vi.stubGlobal('window', { localStorage: storage })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is off by default', () => {
    expect(loadAmbientPreference()).toBe(false)
  })

  it('is remembered on the device', () => {
    saveAmbientPreference(true)
    expect(storage.data.get(AMBIENT_PREFERENCE_KEY)).toBe('on')
    expect(loadAmbientPreference()).toBe(true)
    saveAmbientPreference(false)
    expect(loadAmbientPreference()).toBe(false)
  })

  it('falls back to off when storage throws', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('denied')
      },
    })
    expect(loadAmbientPreference()).toBe(false)
    expect(() => saveAmbientPreference(true)).not.toThrow()
  })
})

describe('ambientUrl', () => {
  it('prefers webm and falls back to m4a, both same-origin', () => {
    expect(ambientUrl(() => 'probably')).toBe('/ambient/night-walk.webm')
    expect(ambientUrl((mime) => (mime.includes('mp4') ? 'maybe' : ''))).toBe(
      '/ambient/night-walk.m4a',
    )
    expect(ambientUrl(() => '')).toBeNull()
  })
})

describe('AmbientPlayer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does not load anything until it is turned on', () => {
    const { FakeAudio, created } = fakeAudioClass()
    vi.stubGlobal('Audio', FakeAudio)
    const player = new AmbientPlayer()
    player.apply('off')
    const element = created.at(-1)!
    expect(element.src).toBe('')
    expect(element.playCalls).toBe(0)
  })

  it('loops quietly, ducks under narration, and stops', () => {
    const { FakeAudio, created } = fakeAudioClass()
    vi.stubGlobal('Audio', FakeAudio)
    const player = new AmbientPlayer()
    const element = created.at(-1)!
    expect(player.volumeControllable).toBe(true)

    player.apply('full')
    expect(element.loop).toBe(true)
    expect(element.src).toBe('/ambient/night-walk.webm')
    expect(element.paused).toBe(false)
    vi.advanceTimersByTime(2000)
    expect(element.volume).toBeCloseTo(AMBIENT_VOLUME)

    player.apply('ducked')
    vi.advanceTimersByTime(300)
    expect(element.volume).toBeCloseTo(AMBIENT_DUCKED_VOLUME)
    expect(element.paused).toBe(false)

    player.apply('off')
    vi.advanceTimersByTime(400)
    expect(element.paused).toBe(true)
  })

  it('pauses at once where volume cannot be set (iOS)', () => {
    const { FakeAudio, created } = fakeAudioClass({ fixedVolume: true, canPlay: ['m4a'] })
    vi.stubGlobal('Audio', FakeAudio)
    const player = new AmbientPlayer()
    const element = created.at(-1)!
    expect(player.volumeControllable).toBe(false)
    player.apply('full')
    expect(element.src).toBe('/ambient/night-walk.m4a')
    expect(element.paused).toBe(false)
    player.apply('off')
    expect(element.paused).toBe(true)
  })

  it('swallows a blocked play() so narration is never affected', async () => {
    const { FakeAudio, created } = fakeAudioClass()
    vi.stubGlobal('Audio', FakeAudio)
    const player = new AmbientPlayer()
    const element = created.at(-1)!
    element.play = () => Promise.reject(new DOMException('blocked', 'NotAllowedError'))
    expect(() => player.apply('full')).not.toThrow()
    await Promise.resolve()
  })

  it('fetches the file once when asked, for the offline cache', () => {
    const { FakeAudio } = fakeAudioClass()
    vi.stubGlobal('Audio', FakeAudio)
    const fetchMock = vi.fn(() => Promise.resolve(new Response('')))
    vi.stubGlobal('fetch', fetchMock)
    const player = new AmbientPlayer()
    player.warmCache()
    player.warmCache()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/ambient/night-walk.webm')
  })

  it('is unsupported without Audio', () => {
    vi.stubGlobal('Audio', undefined)
    expect(new AmbientPlayer().supported).toBe(false)
  })
})
