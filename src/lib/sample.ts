/**
 * "Hear a sample" on the start screen (FAT-214).
 *
 * A cold visitor can hear how the tour sounds before any safety notice, GPS
 * explainer or permission prompt. The sample is the opening of the first
 * stop's real narration, spoken with the same device voice and speed the
 * tour uses. It needs no permission: speechSynthesis is not gated.
 *
 * The text selection and the playback sequencing are kept here, free of
 * React and of the global `speechSynthesis`, so tests can drive them with a
 * fake speech engine.
 */

import type { Tour } from '../types/tour'
import {
  DEFAULT_NARRATION_CONFIG,
  NARRATION_TIMING,
  describeSpeechError,
  splitForSpeaking,
  splitIntoSentences,
} from './narration'

/** Keep adding sentences until the sample has at least this many words. */
export const SAMPLE_MIN_WORDS = 35
/** Never add a sentence that would take the sample past this many words. */
export const SAMPLE_MAX_WORDS = 75
/** Speaking pace for the length hint, matching the tour estimate. */
const SAMPLE_WPM = 150

/**
 * Opening stage directions ("You are standing on the public sidewalk…") tell
 * a walker where to look; they don't show what the tour sounds like, so the
 * sample skips them when the stop has more to say.
 */
const STAGE_DIRECTION = /^(you are standing|you're standing|stand |standing )/i

export interface NarrationSample {
  stopName: string
  text: string
  sentences: string[]
  words: number
  /** Rough spoken length at 150 wpm, rounded to 5 seconds (minimum 5). */
  seconds: number
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word.length > 0).length
}

/** The opening of stop 1's narration, a few whole sentences long. */
export function narrationSample(tour: Tour): NarrationSample | null {
  const stop = tour.stops[0]
  if (!stop) return null
  let sentences = splitIntoSentences(stop.narration).map((s) => s.text)
  while (sentences.length > 2 && STAGE_DIRECTION.test(sentences[0])) {
    sentences = sentences.slice(1)
  }
  if (sentences.length === 0) return null

  const picked: string[] = []
  let words = 0
  for (const sentence of sentences) {
    const count = wordCount(sentence)
    if (picked.length > 0 && words + count > SAMPLE_MAX_WORDS) break
    picked.push(sentence)
    words += count
    if (words >= SAMPLE_MIN_WORDS) break
  }

  return {
    stopName: stop.name,
    text: picked.join(' '),
    sentences: picked,
    words,
    seconds: Math.max(5, Math.round(((words / SAMPLE_WPM) * 60) / 5) * 5),
  }
}

/** The slice of the Web Speech API the sample player needs. */
export interface SpeechEngine {
  speak(utterance: SpeechSynthesisUtterance): void
  cancel(): void
  readonly speaking: boolean
  readonly pending: boolean
}

export interface PlaySampleOptions {
  synth: SpeechEngine
  voice: SpeechSynthesisVoice | null
  rate: number
  /** Builds an utterance; tests pass a plain-object fake. */
  makeUtterance?: (text: string) => SpeechSynthesisUtterance
  /** If no audio starts in this time, report a problem instead of spinning. */
  startTimeoutMs?: number
  onStart?: () => void
  onEnd: () => void
  onError: (message: string) => void
}

export const SAMPLE_START_TIMEOUT_MS = 6000

export const SAMPLE_SILENT_MESSAGE =
  "No sound came out. Check that your phone isn't on silent and the volume is up, then try again."

/**
 * Speak the sample sentences in order. Returns a stop function. Every
 * callback fires at most once overall, and none fire after stop().
 *
 * Must be called from a tap: iOS only allows speech that starts inside a
 * user gesture, so the first speak() is issued synchronously unless other
 * speech has to be cancelled first.
 */
export function playSample(sentences: string[], options: PlaySampleOptions): () => void {
  const {
    synth,
    voice,
    rate,
    makeUtterance = (text: string) => new SpeechSynthesisUtterance(text),
    startTimeoutMs = SAMPLE_START_TIMEOUT_MS,
    onStart,
    onEnd,
    onError,
  } = options

  let done = false
  let started = false
  let startTimer: ReturnType<typeof setTimeout> | null = null
  let speakTimer: ReturnType<typeof setTimeout> | null = null

  const finish = (outcome: () => void) => {
    if (done) return
    done = true
    if (startTimer) clearTimeout(startTimer)
    if (speakTimer) clearTimeout(speakTimer)
    outcome()
  }

  const chunks = sentences.flatMap((sentence) => splitForSpeaking(sentence))
  if (chunks.length === 0) {
    finish(onEnd)
    return () => {}
  }

  const utterances = chunks.map((chunk, index) => {
    const utterance = makeUtterance(chunk)
    utterance.rate = rate
    utterance.pitch = DEFAULT_NARRATION_CONFIG.pitch
    utterance.volume = DEFAULT_NARRATION_CONFIG.volume
    utterance.lang = voice?.lang ?? DEFAULT_NARRATION_CONFIG.lang
    if (voice) utterance.voice = voice
    utterance.onstart = () => {
      if (done || started) return
      started = true
      if (startTimer) clearTimeout(startTimer)
      onStart?.()
    }
    utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
      // Cancelled by us, by Start tour, or by other speech: a quiet stop.
      if (event.error === 'interrupted' || event.error === 'canceled') {
        finish(onEnd)
      } else {
        synth.cancel()
        finish(() =>
          onError(describeSpeechError(event.error).replace('Tap Retry', 'Try again')),
        )
      }
    }
    if (index === chunks.length - 1) {
      utterance.onend = () => finish(onEnd)
    }
    return utterance
  })

  const speakAll = () => {
    if (done) return
    for (const utterance of utterances) synth.speak(utterance)
    startTimer = setTimeout(() => {
      if (started) return
      synth.cancel()
      finish(() => onError(SAMPLE_SILENT_MESSAGE))
    }, startTimeoutMs)
  }

  if (synth.speaking || synth.pending) {
    // Chrome drops a speak() issued right after cancel(); wait a beat.
    synth.cancel()
    speakTimer = setTimeout(speakAll, NARRATION_TIMING.cancelSpeakDelayMs)
  } else {
    speakAll()
  }

  return () => {
    if (done) return
    finish(() => {})
    synth.cancel()
  }
}
