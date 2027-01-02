/**
 * Start screen shown before tour begins.
 *
 * Includes the FAT-43 "Test audio" button so the walker can verify speech
 * output with a single tap before starting the walk, and the FAT-47
 * per-stop "Start here" actions so the walker can begin the tour at any
 * stop instead of always stop 1.
 *
 * FAT-49: a voice picker and Speed control so the walker can soften the
 * delivery before the walk. Both persist in localStorage; both are hidden
 * when the device exposes no voices (keep the FAT-43 behavior).
 *
 * FAT-214: the screen sells the tour before asking for anything. It opens
 * with a trust line, the selected city (photo, hook, walk numbers, a spoken
 * sample of stop 1 and Start Tour), then a card for every city. Nothing on
 * this screen asks for a permission; the safety notice and GPS explainer
 * come after Start Tour.
 *
 * FAT-322: on phones and tablets the hero also carries a swipeable strip of
 * every city (CityStrip), so all of them are reachable from the first screen.
 */

import { useEffect, useRef, useState } from 'react'
import type { Tour, CityEntry } from '../types/tour'
import { appleMapsDirectionsUrl, googleMapsDirectionsUrl } from '../lib/mapsLinks'
import {
  DEFAULT_NARRATION_CONFIG,
  SPEED_OPTIONS,
  formatAudioCheck,
  getVoices,
  loadSpeechRate,
  loadVoicePreference,
  pickBestVoice,
  runAudioCheck,
  saveSpeechRate,
  saveVoicePreference,
  voiceRank,
  type AudioCheckResult,
  type VoiceOption,
} from '../lib/narration'
import { imageUrl } from '../lib/tourPaths'
import {
  NARRATOR_VOICE_LABEL,
  NARRATOR_VOICE_URI,
  loadCityNarratorAudio,
  runNarratorCheck,
  stopAudioSource,
  type CityNarratorAudio,
} from '../lib/narratorAudio'
import { CityCards, PhotoCredit } from './CityCards'
import { CityStrip } from './CityStrip'
import { OFFLINE_NOTE, TRUST_POINTS, formatCardStats } from '../lib/cityCard'
import { SamplePlayer } from './SamplePlayer'

interface StartScreenProps {
  tour: Tour
  city: CityEntry
  cities: CityEntry[]
  onStartTour: () => void
  onStartAtStop: (index: number) => void
  onCityChange: (cityId: string) => void
  wakeLockSupported: boolean
  speechSupported: boolean
  fallbackMessage: string | null
  /**
   * FAT-240: the fallback is the "temporarily offline" notice. It is shown
   * right above the city picker, which the app scrolls into view.
   */
  offlineCity?: boolean
  /**
   * FAT-293: the fallback says the chosen city could not be loaded (offline,
   * never opened on this device). Shown in the same place as `offlineCity`.
   */
  unavailableCity?: boolean
}

export function StartScreen({
  tour,
  city,
  cities,
  onStartTour,
  onStartAtStop,
  onCityChange,
  wakeLockSupported,
  speechSupported,
  fallbackMessage,
  offlineCity = false,
  unavailableCity = false,
}: StartScreenProps) {
  // Both notices sit right above the city picker, which App scrolls into view.
  const noticeByPicker = offlineCity || unavailableCity
  const [audioCheck, setAudioCheck] = useState<AudioCheckResult | null>(null)
  const [checkingAudio, setCheckingAudio] = useState(false)
  // Voice picker state (FAT-49). Null means "not loaded yet"; an empty list
  // means the device exposed no voices for the tour language.
  const [voiceOptions, setVoiceOptions] = useState<VoiceOption[] | null>(null)
  // FAT-227: the pre-recorded narrator is the default when no voice is saved.
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>(
    () => loadVoicePreference() ?? NARRATOR_VOICE_URI,
  )
  const [bestDeviceVoiceURI, setBestDeviceVoiceURI] = useState<string>('')
  const [speed, setSpeed] = useState<number>(() => loadSpeechRate())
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

  useEffect(() => {
    if (!speechSupported) return
    let cancelled = false
    getVoices().then((voices) => {
      if (cancelled) return
      const tourLang = DEFAULT_NARRATION_CONFIG.lang
      const tourPrefix = tourLang.split('-')[0]
      const options: VoiceOption[] = voices
        .filter(
          (v) => v.lang.toLowerCase().replace('_', '-').split('-')[0] === tourPrefix,
        )
        .sort((a, b) => voiceRank(b, tourLang) - voiceRank(a, tourLang))
        .map((v) => ({ voice: v, name: v.name, lang: v.lang }))
      setVoiceOptions(options)
      const saved = loadVoicePreference()
      const initial =
        options.find((o) => o.voice.voiceURI === saved)?.voice ??
        pickBestVoice(voices, tourLang)
      if (initial && options.some((o) => o.voice.voiceURI === initial.voiceURI)) {
        setBestDeviceVoiceURI(initial.voiceURI)
      }
    })
    return () => {
      cancelled = true
    }
  }, [speechSupported])

  // Choosing a card loads that city; once it has loaded, move focus (and the
  // view) to the selected-city panel so the walker sees what they picked.
  const featuredHeadingRef = useRef<HTMLHeadingElement>(null)
  const focusFeaturedOnLoad = useRef(false)
  useEffect(() => {
    if (!focusFeaturedOnLoad.current) return
    focusFeaturedOnLoad.current = false
    // FAT-293: when the chosen city could not load, App brings the notice by
    // the picker into view instead.
    if (noticeByPicker) return
    featuredHeadingRef.current?.focus()
  }, [city.id, fallbackMessage, noticeByPicker])

  const handleSelectCity = (cityId: string) => {
    if (cityId === city.id) {
      featuredHeadingRef.current?.focus()
      return
    }
    focusFeaturedOnLoad.current = true
    onCityChange(cityId)
  }

  // What the picker shows: the narrator when chosen and this city has it,
  // else the saved device voice, else the ranked best device voice.
  const narratorSelected = selectedVoiceURI === NARRATOR_VOICE_URI && narrator !== null
  const pickerValue = narratorSelected
    ? NARRATOR_VOICE_URI
    : (voiceOptions?.some((o) => o.voice.voiceURI === selectedVoiceURI) ?? false)
      ? selectedVoiceURI
      : bestDeviceVoiceURI
  const firstStop = tour.stops[0]
  const narratorCheckUrl =
    narrator && firstStop
      ? (stopAudioSource(narrator, firstStop, 'narration', tour.name)?.urls[0] ?? null)
      : null
  const canTestAudio = speechSupported || (narratorSelected && narratorCheckUrl !== null)
  const showVoiceSettings =
    (voiceOptions !== null && voiceOptions.length > 0) || narrator !== null

  const handleTestAudio = async () => {
    setCheckingAudio(true)
    setAudioCheck(null)
    try {
      if (narratorSelected && narratorCheckUrl) {
        setAudioCheck(await runNarratorCheck(narratorCheckUrl, voiceOptions?.length ?? 0))
        return
      }
      const selected = voiceOptions?.find((o) => o.voice.voiceURI === pickerValue) ?? null
      setAudioCheck(await runAudioCheck(selected?.voice ?? null))
    } finally {
      setCheckingAudio(false)
    }
  }

  const handleVoiceChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const uri = event.target.value
    setSelectedVoiceURI(uri)
    saveVoicePreference(uri)
  }

  const handleSpeedChange = (rate: number) => {
    setSpeed(rate)
    saveSpeechRate(rate)
  }

  return (
    <div className="start-screen">
      <header className="start-masthead">
        {/* FAT-223: on phones and tablets the selected city's photo fills the
            first screen behind the title, and the featured panel's copy of the
            photo is hidden (CSS), so each layout shows one described image.
            Wide screens hide this one and keep the side-by-side feature. */}
        <div className="hero-media">
          <img
            src={imageUrl(city.id, city.card.image.src)}
            alt={city.card.image.alt}
            width={960}
            height={540}
            fetchPriority="high"
            decoding="async"
          />
        </div>
        <div className="hero-copy">
          <p className="eyebrow">Self-guided ghost walks</p>
          <h1>Haunted Sidewalks</h1>
          <p className="lede">
            Walk real streets after dark while your phone tells the history and the ghost
            stories at each stop.
          </p>
          <div className="hero-actions">
            <p className="hero-tour">
              <span className="hero-tour-city">{city.name}</span>
              <span className="hero-tour-stats">{formatCardStats(city.card)}</span>
            </p>
            <button
              className="btn btn-primary btn-hero"
              onClick={onStartTour}
              type="button"
            >
              Start the walk
            </button>
          </div>
          <ul className="trust-line" aria-label="About this app">
            {TRUST_POINTS.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
        {cities.length > 1 && (
          <CityStrip
            cities={cities}
            selectedCityId={city.id}
            onSelect={handleSelectCity}
          />
        )}
      </header>

      {fallbackMessage && !noticeByPicker && (
        <p className="fallback-banner" role="status" aria-live="polite">
          {fallbackMessage}
        </p>
      )}

      <section className="featured-city" aria-labelledby="featured-city-name">
        <figure className="featured-photo">
          <img
            src={imageUrl(city.id, city.card.image.src)}
            alt={city.card.image.alt}
            width={960}
            height={540}
            fetchPriority="high"
            decoding="async"
          />
          <figcaption className="photo-credit">
            <PhotoCredit city={city} />
          </figcaption>
        </figure>

        <div className="featured-body">
          <header className="tour-header">
            <p className="eyebrow">{city.name}</p>
            <h2 id="featured-city-name" ref={featuredHeadingRef} tabIndex={-1}>
              {tour.name}
            </h2>
            <p className="featured-hook">{city.card.hook}</p>
            <p className="tour-stats">
              <span>{formatCardStats(city.card)}</span>
              {city.card.afterDark && (
                <span className="city-card-tag after-dark">Best after dark</span>
              )}
            </p>
            <p className="tour-description">{tour.description}</p>
          </header>

          <SamplePlayer key={tour.id} tour={tour} speechSupported={speechSupported} />

          <button
            className="btn btn-primary btn-start"
            onClick={onStartTour}
            type="button"
          >
            Start Tour
          </button>
          <p className="start-hint">
            Next: a short safety note, then you choose whether to share your location.
          </p>
          <p className="start-hint offline-note">{OFFLINE_NOTE}</p>
        </div>
      </section>

      {fallbackMessage && noticeByPicker && (
        <p
          id="offline-city-notice"
          className="fallback-banner"
          role="status"
          aria-live="polite"
        >
          {fallbackMessage}
        </p>
      )}

      {cities.length > 1 && (
        <CityCards cities={cities} selectedCityId={city.id} onSelect={handleSelectCity} />
      )}

      <div className="start-preview">
        <h3>Stops on this tour ({tour.stops.length})</h3>
        <ul className="stop-list">
          {tour.stops.map((stop, index) => (
            <li key={stop.id} className="stop-list-item">
              <span className="stop-index">{index + 1}</span>
              <div className="stop-details">
                <strong>{stop.name}</strong>
                <span>{stop.address}</span>
              </div>
              <div className="stop-directions">
                <button
                  className="btn btn-secondary stop-start-btn"
                  onClick={() => onStartAtStop(index)}
                  aria-label={`Start the tour at stop ${index + 1}: ${stop.name}`}
                  type="button"
                >
                  Start here
                </button>
                <a
                  href={googleMapsDirectionsUrl(stop.viewpoint.lat, stop.viewpoint.lon)}
                  target="_blank"
                  rel="noopener"
                  aria-label={`Open ${stop.name} in Google Maps`}
                >
                  Google Maps
                </a>
                <a
                  href={appleMapsDirectionsUrl(stop.viewpoint.lat, stop.viewpoint.lon)}
                  target="_blank"
                  rel="noopener"
                  aria-label={`Open ${stop.name} in Apple Maps`}
                >
                  Apple Maps
                </a>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <details className="audio-settings">
        <summary>Voice, speed and sound check</summary>
        <div className="capability-status" role="status" aria-live="polite">
          <div className={`capability ${speechSupported ? 'supported' : 'unsupported'}`}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              {speechSupported ? (
                <path
                  d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z"
                  fill="currentColor"
                />
              ) : (
                <path
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"
                  fill="currentColor"
                />
              )}
            </svg>
            <span>{speechSupported ? 'Speech ready' : 'Speech unsupported'}</span>
          </div>
          <div
            className={`capability ${wakeLockSupported ? 'supported' : 'unsupported'}`}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              {wakeLockSupported ? (
                <path
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z"
                  fill="currentColor"
                />
              ) : (
                <path
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"
                  fill="currentColor"
                />
              )}
            </svg>
            <span>{wakeLockSupported ? 'Wake Lock ready' : 'Wake Lock unsupported'}</span>
          </div>
        </div>

        <div className="audio-check">
          <button
            className="btn btn-secondary audio-check-button"
            onClick={handleTestAudio}
            disabled={!canTestAudio || checkingAudio}
            type="button"
          >
            {checkingAudio ? 'Testing audio…' : 'Test audio'}
          </button>
          {audioCheck && (
            <p className="audio-check-result" role="status" aria-live="polite">
              {formatAudioCheck(audioCheck)}
            </p>
          )}
          {!speechSupported && !narrator && (
            <p className="audio-check-hint">
              This browser cannot speak. Narration needs Safari (iOS) or Chrome (Android).
            </p>
          )}
        </div>

        {showVoiceSettings && (
          <div className="voice-settings">
            <label className="voice-settings-label" htmlFor="voice-picker">
              Voice
            </label>
            <select
              id="voice-picker"
              className="voice-picker"
              value={pickerValue}
              onChange={handleVoiceChange}
            >
              {narrator && (
                <option value={NARRATOR_VOICE_URI}>{NARRATOR_VOICE_LABEL}</option>
              )}
              {(voiceOptions ?? []).map((option) => (
                <option key={option.voice.voiceURI} value={option.voice.voiceURI}>
                  {option.name}
                </option>
              ))}
            </select>

            <div className="voice-settings-row">
              <span className="voice-settings-label" id="speed-label">
                Speed
              </span>
              <div className="speed-control" role="group" aria-labelledby="speed-label">
                {SPEED_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`speed-option${speed === option ? ' active' : ''}`}
                    aria-pressed={speed === option}
                    onClick={() => handleSpeedChange(option)}
                  >
                    {option}×
                  </button>
                ))}
              </div>
            </div>

            <p className="voice-settings-hint">
              {narrator
                ? 'The Haunted Sidewalks narrator is a recorded voice and sounds the same on every phone. '
                : ''}
              Tip: the best-sounding voices are iPhone “Ava (Premium)” or “Siri” (download
              free in Settings › Accessibility › Spoken Content › Voices), Android “Google
              US English” (Settings › Text-to-speech), and on a computer any voice marked
              Natural or Online. A slower speed suits the stories.
            </p>
          </div>
        )}
      </details>

      <p className="footer-note">
        Map data ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
          OpenStreetMap
        </a>{' '}
        contributors
      </p>
      {cities.length > 1 && (
        <details className="photo-credits">
          <summary>Photo credits</summary>
          <ul>
            {cities.map((candidate) => (
              <li key={candidate.id}>
                <PhotoCredit city={candidate} withCity />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
