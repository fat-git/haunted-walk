/**
 * Pre-recorded "Haunted Sidewalks narrator" audio (FAT-227).
 *
 * Cities can ship one audio file per narration sentence, rendered offline by
 * scripts/render-narration.mjs (see docs/NARRATION_AUDIO.md). This module finds
 * those files for a stop and keeps one shared <audio> element. NarrationEngine
 * plays them, and falls back to Web Speech when a city has no audio, a file
 * fails, or the walker picked a device voice.
 */

import type { TourStop } from '../types/tour'
import { loadVoicePreference, splitIntoSentences } from './narration'
import {
  audioManifestUrl,
  audioSentenceUrl,
  registryUrl,
  routeUrl,
  tourUrl,
} from './tourPaths'
import { withBase } from './url'

/** Voice-picker value for the pre-recorded narrator (stored like a voiceURI). */
export const NARRATOR_VOICE_URI = 'haunted-walk:narrator'

/** Picker label for the pre-recorded narrator. */
export const NARRATOR_VOICE_LABEL = 'Haunted Sidewalks narrator (recommended)'

/** Shape of public/tours/<city>/audio/manifest.json. */
export interface AudioManifest {
  schemaVersion: 1
  voice: { id: string; engine: string; model: string; speed: number; license: string }
  formats: string[]
  stops: Record<string, { narration?: string[]; extraStory?: string[] }>
}

export type AudioTrack = 'narration' | 'extraStory'

/** Everything NarrationEngine needs to play one track from files. */
export interface NarratorAudioSource {
  /** One URL per sentence, in splitIntoSentences() order. */
  urls: string[]
  /** Lock-screen title (the stop name). */
  title: string
  /** Lock-screen album (the tour name). */
  album: string
}

/** A city's manifest plus the format this browser will play. */
export interface CityNarratorAudio {
  cityId: string
  manifest: AudioManifest
  format: string
}

/** MIME types used to ask the browser what it can play. */
const FORMAT_MIME: Record<string, string> = {
  webm: 'audio/webm; codecs="opus"',
  m4a: 'audio/mp4; codecs="mp4a.40.2"',
}

/**
 * True when the walker wants the narrator: no saved voice yet (the narrator
 * is the default) or the narrator explicitly chosen.
 */
export function prefersNarrator(): boolean {
  const saved = loadVoicePreference()
  return saved === null || saved === NARRATOR_VOICE_URI
}

/** First manifest format this browser reports it can play, or null. */
export function chooseAudioFormat(
  formats: readonly string[],
  canPlayType: (mime: string) => string = defaultCanPlayType,
): string | null {
  for (const format of formats) {
    const mime = FORMAT_MIME[format]
    if (mime && canPlayType(mime) !== '') return format
  }
  return null
}

function defaultCanPlayType(mime: string): string {
  if (typeof document === 'undefined') return ''
  return document.createElement('audio').canPlayType(mime)
}

const manifestCache = new Map<string, Promise<CityNarratorAudio | null>>()

/**
 * Load a city's narrator audio, or null when the city has none, the manifest
 * is unreadable, or the browser cannot play any shipped format. Never rejects.
 */
export function loadCityNarratorAudio(
  cityId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CityNarratorAudio | null> {
  const cached = manifestCache.get(cityId)
  if (cached) return cached
  const promise = (async () => {
    try {
      const response = await fetchImpl(audioManifestUrl(cityId))
      if (!response.ok) return null
      const manifest = (await response.json()) as AudioManifest
      if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.formats)) return null
      const format = chooseAudioFormat(manifest.formats)
      return format ? { cityId, manifest, format } : null
    } catch {
      return null
    }
  })()
  manifestCache.set(cityId, promise)
  // A failed load (offline first visit) may succeed later, so do not pin it.
  promise.then((result) => {
    if (result === null) manifestCache.delete(cityId)
  })
  return promise
}

/** Text of a stop's track, as NarrationEngine would speak it. */
export function trackText(stop: TourStop, track: AudioTrack): string | undefined {
  return track === 'narration' ? stop.narration : stop.extraStory?.text
}

/**
 * Sentence URLs for one track of a stop, or null when the files do not cover
 * that text. The build (validate:tours) proves every hash matches; the
 * sentence count is re-checked here so a mismatched deploy falls back to Web
 * Speech instead of reading the wrong lines.
 */
export function stopAudioSource(
  audio: CityNarratorAudio | null,
  stop: TourStop,
  track: AudioTrack,
  album: string,
): NarratorAudioSource | null {
  if (!audio) return null
  const text = trackText(stop, track)
  const hashes = audio.manifest.stops[stop.id]?.[track]
  if (!text || !Array.isArray(hashes)) return null
  const count = splitIntoSentences(text).length
  if (count === 0 || hashes.length !== count) return null
  const urls = hashes.map((_, i) =>
    audioSentenceUrl(audio.cityId, stop.id, track, i, audio.format),
  )
  return { urls, title: stop.name, album }
}

/**
 * The city's data files (FAT-255). On a first visit these are fetched before
 * the service worker controls the page, so they are not cached yet; fetching
 * them again once the tour has started stores them (CacheFirst tour-data), so
 * the tour can be reopened fully offline, not just keep playing.
 */
export function cityDataUrls(cityId: string): string[] {
  return [registryUrl(), tourUrl(cityId), routeUrl(cityId), audioManifestUrl(cityId)]
}

/** Every file of a city in the chosen format (for offline download). */
export function cityAudioUrls(audio: CityNarratorAudio): string[] {
  const urls: string[] = []
  for (const [stopId, tracks] of Object.entries(audio.manifest.stops)) {
    for (const track of ['narration', 'extraStory'] as const) {
      tracks[track]?.forEach((_, i) => {
        urls.push(audioSentenceUrl(audio.cityId, stopId, track, i, audio.format))
      })
    }
  }
  return urls
}

/**
 * Fetch every file of a city so the service worker caches it (CacheFirst,
 * see vite.config.ts) and the tour narrates offline afterwards. Sequential
 * and abortable so it never competes hard with the map or GPS. Resolves with
 * the number of files fetched.
 */
export async function downloadCityAudio(
  audio: CityNarratorAudio,
  options: {
    signal?: AbortSignal
    onProgress?: (done: number, total: number) => void
  } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  const urls = [...cityDataUrls(audio.cityId), ...cityAudioUrls(audio)]
  let done = 0
  for (const url of urls) {
    if (options.signal?.aborted) break
    try {
      const response = await fetchImpl(url, { signal: options.signal })
      // Drain the body so the cache entry is complete.
      if (response.ok) await response.arrayBuffer()
    } catch {
      if (options.signal?.aborted) break
    }
    done += 1
    options.onProgress?.(done, urls.length)
  }
  return done
}

/**
 * FAT-249: fetch just the city's data files (registry, tour, route, audio
 * manifest) so the service worker caches them and the tour reopens offline
 * even when no narrator audio is downloaded (device voice chosen, Save-Data
 * on, or a city without recordings). A few small JSON files, all fetched on
 * the first visit already, so this runs regardless of Save-Data. Failures are
 * ignored: the walker is still online-only, as before.
 */
export async function cacheCityData(
  cityId: string,
  options: { signal?: AbortSignal } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  for (const url of cityDataUrls(cityId)) {
    if (options.signal?.aborted) return
    try {
      const response = await fetchImpl(url, { signal: options.signal })
      if (response.ok) await response.arrayBuffer()
    } catch {
      if (options.signal?.aborted) return
    }
  }
}

/** True when the visitor asked the browser to save data. */
export function saveDataRequested(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
    .connection
  return connection?.saveData === true
}

let sharedAudio: HTMLAudioElement | null = null

/**
 * The one <audio> element all narration uses. iOS only lets a page start
 * audio without a tap on an element that a tap has already started, so
 * reusing one element (unlocked by unlockNarratorAudio) lets narration start
 * on geofence arrival.
 */
export function getNarratorAudioElement(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null
  if (!sharedAudio) {
    sharedAudio = new Audio()
    sharedAudio.preload = 'auto'
  }
  return sharedAudio
}

/** Must run inside a user gesture: plays a short silent clip on the shared element. */
export function unlockNarratorAudio(): void {
  const element = getNarratorAudioElement()
  if (!element) return
  if (element.src && !element.paused) return
  element.muted = true
  element.src = withBase('silence.m4a')
  const restore = () => {
    element.pause()
    element.muted = false
  }
  try {
    element.play().then(restore, restore)
  } catch {
    restore()
  }
}

/** Test hook: forget the shared element and cached manifests. */
export function resetNarratorAudioForTests(): void {
  sharedAudio = null
  manifestCache.clear()
}

/**
 * "Test audio" for the narrator (FAT-227): play the first recorded sentence
 * of the city's first stop on the shared element and report like the speech
 * check. Must be called from a tap. Never rejects.
 */
export function runNarratorCheck(
  url: string,
  voiceCount: number,
  timeoutMs: number = 8000,
): Promise<{
  voiceCount: number
  voiceName: string | null
  started: boolean
  ended: boolean
  error: string | null
}> {
  return new Promise((resolve) => {
    const result = {
      voiceCount,
      voiceName: 'Haunted Sidewalks narrator',
      started: false,
      ended: false,
      error: null as string | null,
    }
    const element = getNarratorAudioElement()
    if (!element) {
      result.error = 'this browser cannot play audio files'
      resolve(result)
      return
    }
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      element.onplaying = null
      element.onended = null
      element.onerror = null
      resolve(result)
    }
    const timer = setTimeout(() => {
      if (!result.started) {
        result.error = 'audio did not start within the timeout'
        element.pause()
      }
      finish()
    }, timeoutMs)
    element.onplaying = () => {
      result.started = true
      clearTimeout(timer)
    }
    element.onended = () => {
      result.ended = true
      finish()
    }
    element.onerror = () => {
      result.error = 'the narration file could not load'
      finish()
    }
    element.muted = false
    element.src = url
    element.play().catch((error: unknown) => {
      if (settled) return
      result.error =
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'playback was blocked; check that silent mode is off'
          : 'the narration file could not play'
      finish()
    })
  })
}
