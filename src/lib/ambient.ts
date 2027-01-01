/**
 * Optional ambient soundscape (FAT-324): a quiet loop of night wind, a distant
 * bell and footsteps that plays between stops and ducks under the narration.
 *
 * - Off by default. The walker's choice is kept in localStorage on this
 *   device only.
 * - It has its own <audio> element and never touches the narrator's, so it
 *   cannot block or delay narration. Every play() failure is swallowed.
 * - The file itself is mixed quiet (public/ambient/CREDITS.md). Where the
 *   browser lets a page set the volume it is lowered further, and lowered
 *   again while narration plays. iOS Safari ignores `volume`, so there it
 *   pauses while narration plays instead.
 * - Offline: turning it on fetches the file once in full, so the service
 *   worker's ambient cache holds it (vite.config.ts). It is not precached, so
 *   walkers who never turn it on never download it.
 */

import { chooseAudioFormat } from './narratorAudio'
import { withBase } from './url'

export const AMBIENT_PREFERENCE_KEY = 'haunted-walk.ambient'

/** Formats in public/ambient/, in order of preference. */
export const AMBIENT_FORMATS = ['webm', 'm4a'] as const

/** Element volume between stops (the file is already quiet). */
export const AMBIENT_VOLUME = 0.6
/** Element volume while narration plays, where volume can be set. */
export const AMBIENT_DUCKED_VOLUME = 0.12

/** How the loop should sound right now. */
export type AmbientTarget = 'off' | 'full' | 'ducked'

export interface AmbientInputs {
  /** The walker turned ambient sound on. */
  enabled: boolean
  /** A walk is in progress and not paused. */
  walking: boolean
  /** Narration or the extra story is playing. */
  narrating: boolean
  /** The browser honours HTMLMediaElement.volume (false on iOS Safari). */
  volumeControllable: boolean
}

/**
 * Pure decision: off unless enabled and walking; under narration, ducked where
 * volume works and paused where it does not, so the voice is never drowned.
 */
export function ambientTarget({
  enabled,
  walking,
  narrating,
  volumeControllable,
}: AmbientInputs): AmbientTarget {
  if (!enabled || !walking) return 'off'
  if (narrating) return volumeControllable ? 'ducked' : 'off'
  return 'full'
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** The saved choice; false (off) when nothing was saved or storage fails. */
export function loadAmbientPreference(): boolean {
  try {
    return storage()?.getItem(AMBIENT_PREFERENCE_KEY) === 'on'
  } catch {
    return false
  }
}

export function saveAmbientPreference(enabled: boolean): void {
  try {
    storage()?.setItem(AMBIENT_PREFERENCE_KEY, enabled ? 'on' : 'off')
  } catch {
    // Private mode or quota: the toggle still works for this visit.
  }
}

/** URL of the loop in the first format this browser can play, or null. */
export function ambientUrl(canPlayType?: (mime: string) => string): string | null {
  const format = chooseAudioFormat(AMBIENT_FORMATS, canPlayType)
  return format ? withBase(`ambient/night-walk.${format}`) : null
}

/**
 * True when setting `volume` sticks. iOS Safari keeps it at 1 (the hardware
 * buttons are the only volume control there).
 */
export function volumeIsControllable(element: HTMLMediaElement): boolean {
  const before = element.volume
  try {
    element.volume = 0.5
    const ok = Math.abs(element.volume - 0.5) < 0.01
    element.volume = before
    return ok
  } catch {
    return false
  }
}

const FADE_STEP_MS = 50

/**
 * Owns the ambient <audio> element. `apply()` moves it towards a target with
 * a short fade; `prime()` must run inside a tap so later play() calls are
 * allowed without one.
 */
export class AmbientPlayer {
  private element: HTMLAudioElement | null = null
  private url: string | null = null
  private fadeTimer: ReturnType<typeof setInterval> | null = null
  private warmed = false
  private target: AmbientTarget = 'off'
  readonly volumeControllable: boolean

  constructor() {
    if (typeof Audio === 'undefined') {
      this.volumeControllable = false
      return
    }
    const element = new Audio()
    this.url = ambientUrl((mime) => element.canPlayType(mime))
    element.loop = true
    element.preload = 'none'
    this.element = element
    this.volumeControllable = volumeIsControllable(element)
  }

  get supported(): boolean {
    return this.element !== null && this.url !== null
  }

  /** Fetch the whole file once so the service worker caches it for offline use. */
  warmCache(): void {
    if (this.warmed || !this.url || typeof fetch === 'undefined') return
    this.warmed = true
    fetch(this.url).catch(() => {
      this.warmed = false
    })
  }

  /** Call from a tap: starts the element so iOS allows later play() calls. */
  prime(): void {
    if (this.target === 'off') return
    this.start()
  }

  /** Move to `target`: fade in, duck, or fade out and pause. */
  apply(target: AmbientTarget): void {
    this.target = target
    const element = this.element
    if (!element || !this.url) return
    if (target === 'off') {
      this.fadeTo(0, 300, () => element.pause())
      return
    }
    const volume = target === 'ducked' ? AMBIENT_DUCKED_VOLUME : AMBIENT_VOLUME
    if (element.paused) {
      if (this.volumeControllable) element.volume = 0
      this.start()
    }
    // Duck quickly, come back up slowly.
    this.fadeTo(volume, target === 'ducked' ? 250 : 1500)
  }

  /** Stop and release everything (tour ended). */
  dispose(): void {
    this.clearFade()
    this.target = 'off'
    if (this.element) {
      this.element.pause()
      this.element.removeAttribute('src')
      this.element.load()
    }
  }

  private start(): void {
    const element = this.element
    if (!element || !this.url) return
    if (!element.src) {
      element.src = this.url
      element.preload = 'auto'
    }
    try {
      // A blocked autoplay just leaves it paused; the next tap retries.
      element.play()?.catch(() => {})
    } catch {
      // Older browsers throw synchronously; ignore the same way.
    }
  }

  private clearFade(): void {
    if (this.fadeTimer !== null) clearInterval(this.fadeTimer)
    this.fadeTimer = null
  }

  private fadeTo(volume: number, durationMs: number, done?: () => void): void {
    this.clearFade()
    const element = this.element
    if (!element) return
    if (!this.volumeControllable) {
      done?.()
      return
    }
    const from = element.volume
    const steps = Math.max(1, Math.round(durationMs / FADE_STEP_MS))
    let step = 0
    this.fadeTimer = setInterval(() => {
      step += 1
      const v = from + ((volume - from) * step) / steps
      element.volume = Math.min(1, Math.max(0, v))
      if (step >= steps) {
        this.clearFade()
        done?.()
      }
    }, FADE_STEP_MS)
  }
}
