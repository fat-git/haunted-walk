/**
 * "Hear a sample" (FAT-214): plays the opening of stop 1 with the device
 * voice, before any safety notice, GPS explainer or permission prompt.
 *
 * The sample text appears once it plays (as a transcript, for sound-off and
 * hard-of-hearing listeners), and straight away on a device without speech.
 * It stays folded before that so Start Tour stays near the top on phones.
 */

import { useEffect, useRef, useState } from 'react'
import type { Tour } from '../types/tour'
import {
  NarrationEngine,
  loadSpeechRate,
  loadVoicePreference,
  pickBestVoice,
  splitIntoSentences,
} from '../lib/narration'
import {
  getNarratorAudioElement,
  loadCityNarratorAudio,
  prefersNarrator,
  stopAudioSource,
  type CityNarratorAudio,
} from '../lib/narratorAudio'
import { narrationSample, playSample, type NarrationSample } from '../lib/sample'

export type SampleStatus = 'idle' | 'playing' | 'error'

interface SamplePlayerProps {
  tour: Tour
  speechSupported: boolean
  /** Initial state, for tests that render the markup without a DOM. */
  initialStatus?: SampleStatus
  initialError?: string | null
}

function chooseVoice(): SpeechSynthesisVoice | null {
  const voices = speechSynthesis.getVoices()
  const saved = loadVoicePreference()
  return voices.find((voice) => voice.voiceURI === saved) ?? pickBestVoice(voices)
}

/**
 * FAT-227: the sample's sentences as recorded files, when the city has the
 * narrator and the walker has not picked a device voice. The sample is a run
 * of stop 1's sentences, so its files are a contiguous slice of stop 1's.
 */
function recordedSample(
  tour: Tour,
  sample: NarrationSample,
  narrator: CityNarratorAudio | null,
): { urls: string[]; title: string; album: string } | null {
  const stop = tour.stops[0]
  if (!narrator || !stop || !prefersNarrator()) return null
  const source = stopAudioSource(narrator, stop, 'narration', tour.name)
  if (!source) return null
  const all = splitIntoSentences(stop.narration).map((s) => s.text)
  const start = all.indexOf(sample.sentences[0])
  if (start < 0) return null
  const urls = source.urls.slice(start, start + sample.sentences.length)
  return urls.length === sample.sentences.length ? { ...source, urls } : null
}

export function SamplePlayer({
  tour,
  speechSupported,
  initialStatus = 'idle',
  initialError = null,
}: SamplePlayerProps) {
  const sample = narrationSample(tour)
  const [status, setStatus] = useState<SampleStatus>(initialStatus)
  const [error, setError] = useState<string | null>(initialError)
  const [textShown, setTextShown] = useState(initialStatus !== 'idle')
  const stopRef = useRef<(() => void) | null>(null)
  const [narrator, setNarrator] = useState<CityNarratorAudio | null>(null)

  useEffect(() => {
    let cancelled = false
    loadCityNarratorAudio(tour.city).then((audio) => {
      if (!cancelled) setNarrator(audio)
    })
    return () => {
      cancelled = true
    }
  }, [tour.city])

  // Leaving the start screen or switching city stops the sample.
  useEffect(
    () => () => {
      stopRef.current?.()
      stopRef.current = null
    },
    [],
  )

  if (!sample) return null

  const handleClick = () => {
    if (status === 'playing') {
      stopRef.current?.()
      stopRef.current = null
      setStatus('idle')
      return
    }
    setError(null)
    setTextShown(true)
    setStatus('playing')
    const recorded = sample ? recordedSample(tour, sample, narrator) : null
    const element = recorded ? getNarratorAudioElement() : null
    if (recorded && element) {
      // Same engine as the tour, so the sample has the tour's pauses and
      // falls back to the device voice if a file fails.
      const engine = new NarrationEngine(
        sample.text,
        { rate: loadSpeechRate() },
        { ...recorded, element },
      )
      engine.setOnEnd(() => {
        stopRef.current = null
        setStatus('idle')
      })
      engine.setOnProblem((problem) => {
        engine.stop()
        stopRef.current = null
        setError(problem.message.replace('Tap Retry', 'Try again'))
        setStatus('error')
      })
      engine.play()
      stopRef.current = () => engine.stop()
      return
    }
    stopRef.current = playSample(sample.sentences, {
      synth: speechSynthesis,
      voice: chooseVoice(),
      rate: loadSpeechRate(),
      onEnd: () => {
        stopRef.current = null
        setStatus('idle')
      },
      onError: (message) => {
        stopRef.current = null
        setError(message)
        setStatus('error')
      },
    })
  }

  const playing = status === 'playing'

  const narratorReady = recordedSample(tour, sample, narrator) !== null
  const canPlay = speechSupported || narratorReady

  return (
    <section className="sample-player" aria-labelledby="sample-heading">
      <div className="sample-head">
        <h3 id="sample-heading" className="sample-heading">
          Hear how it sounds
        </h3>
        {canPlay && (
          <button
            type="button"
            className={`btn sample-button${playing ? ' playing' : ''}`}
            onClick={handleClick}
            aria-describedby="sample-note"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              {playing ? (
                <path d="M7 7h10v10H7z" fill="currentColor" />
              ) : (
                <path d="M8 5v14l11-7z" fill="currentColor" />
              )}
            </svg>
            {playing ? 'Stop sample' : `Hear a sample (${sample.seconds} s)`}
          </button>
        )}
      </div>

      {(textShown || !canPlay) && (
        <blockquote className="sample-text">
          <p>{sample.text}</p>
          <footer>From stop 1, {sample.stopName}</footer>
        </blockquote>
      )}

      <p id="sample-note" className="sample-note">
        {narratorReady
          ? 'Plays the Haunted Sidewalks narrator. No location or sign-up needed.'
          : speechSupported
            ? 'Plays here with your phone’s voice. No location or sign-up needed.'
            : 'This browser can’t speak, so here is the text. Narration needs Safari (iOS) or Chrome (Android).'}
      </p>

      <p className="sample-status" role="status" aria-live="polite">
        {playing ? `Playing a sample from ${sample.stopName}…` : (error ?? '')}
      </p>
    </section>
  )
}
