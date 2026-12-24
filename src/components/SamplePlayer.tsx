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
import { loadSpeechRate, loadVoicePreference, pickBestVoice } from '../lib/narration'
import { narrationSample, playSample } from '../lib/sample'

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

  return (
    <section className="sample-player" aria-labelledby="sample-heading">
      <div className="sample-head">
        <h3 id="sample-heading" className="sample-heading">
          Hear how it sounds
        </h3>
        {speechSupported && (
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

      {(textShown || !speechSupported) && (
        <blockquote className="sample-text">
          <p>{sample.text}</p>
          <footer>From stop 1, {sample.stopName}</footer>
        </blockquote>
      )}

      <p id="sample-note" className="sample-note">
        {speechSupported
          ? 'Plays here with your phone’s voice. No location or sign-up needed.'
          : 'This browser can’t speak, so here is the text. Narration needs Safari (iOS) or Chrome (Android).'}
      </p>

      <p className="sample-status" role="status" aria-live="polite">
        {playing ? `Playing a sample from ${sample.stopName}…` : (error ?? '')}
      </p>
    </section>
  )
}
