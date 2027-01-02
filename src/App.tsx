import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { TourHeader } from './components/TourHeader'
import { Map } from './components/Map'
import { NavigationPanel } from './components/NavigationPanel'
import { PlaybackControls } from './components/PlaybackControls'
import { Transcript } from './components/Transcript'
import { SafetyNotice } from './components/SafetyNotice'
import { GpsOnboarding } from './components/GpsOnboarding'
import { StartScreen } from './components/StartScreen'
import { CompletedScreen } from './components/CompletedScreen'
import { StopsSheet } from './components/StopsSheet'
import { EndTourControl, type EndTourIntent } from './components/EndTourControl'
import { ShareButton } from './components/ShareButton'
import { InstallPrompt } from './components/InstallPrompt'
import { cityShareUrl, SITE_ORIGIN, stopShareText } from './lib/share'
import { useStopCard } from './hooks/useStopCard'
import {
  clearCapturedPrompt,
  getCapturedPrompt,
  installMode,
  installPromptUsed,
  isStandalone,
  markInstallPrompt,
  shouldShowInstallPrompt,
  subscribeInstallPrompt,
  wasInstalled,
} from './lib/installPrompt'
import type { TourPhase } from './hooks/useTour'
import { useTour } from './hooks/useTour'
import { useTourHistory } from './hooks/useTourHistory'
import { NarrationEngine } from './lib/narration'
import { cityIdFromLocation, loadTour, type LoadTourResult } from './lib/loadTour'
import type { Tour, CityRegistry, CityEntry } from './types/tour'
import './App.css'

function ErrorScreen({ message }: { message: string }) {
  return (
    <div className="app">
      <main className="shell">
        <header className="masthead">
          <p className="eyebrow">Self-guided ghost tour</p>
          <h1>Haunted Sidewalks</h1>
        </header>
        <section className="card" role="alert">
          <h2>Failed to load tour</h2>
          <p>{message}</p>
          <p className="next">Check your connection and refresh the page.</p>
        </section>
      </main>
      <footer className="footer">
        <p>
          Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>{' '}
          contributors, available under the Open Database License.
        </p>
      </footer>
    </div>
  )
}

function LoadingScreen() {
  return (
    <div className="app">
      <main className="shell">
        <header className="masthead">
          <p className="eyebrow">Self-guided ghost tour</p>
          <h1>Haunted Sidewalks</h1>
        </header>
        <section className="card">
          <p className="status">
            <span className="status-dot" aria-hidden="true" />
            Loading tour…
          </p>
        </section>
      </main>
      <footer className="footer">
        <p>
          Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>{' '}
          contributors, available under the Open Database License.
        </p>
      </footer>
    </div>
  )
}

/**
 * FAT-215: the one-time "Add to Home Screen" prompt. It opens once the
 * walker has moved on from the first stop of this tour run (or finished
 * the tour), if this browser can install the app and it has never been
 * shown before on this device.
 */
function InstallPromptHost({
  phase,
  currentStopIndex,
}: {
  phase: TourPhase
  currentStopIndex: number
}) {
  const nativePrompt = useSyncExternalStore(
    subscribeInstallPrompt,
    getCapturedPrompt,
    () => null,
  )
  const [state, setState] = useState<'waiting' | 'open' | 'closed'>(() =>
    installPromptUsed() ? 'closed' : 'waiting',
  )
  // Stop index the current tour run started at; null when not touring.
  const [firstStopIndex, setFirstStopIndex] = useState<number | null>(null)

  const touring = phase === 'active' || phase === 'paused'
  if (touring && firstStopIndex === null) setFirstStopIndex(currentStopIndex)
  if (phase === 'idle' && firstStopIndex !== null) setFirstStopIndex(null)

  const stopsFinished =
    phase === 'completed' ||
    (touring && firstStopIndex !== null && currentStopIndex !== firstStopIndex)
      ? 1
      : 0

  const mode = installMode({
    standalone: isStandalone() || wasInstalled(),
    hasNativePrompt: nativePrompt !== null,
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    maxTouchPoints: typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
  })

  if (
    state === 'waiting' &&
    shouldShowInstallPrompt({ mode, stopsFinished, alreadyUsed: false })
  ) {
    setState('open')
  }

  // Record it as soon as it is seen: it never shows again on this device,
  // even if the walker never taps either button.
  useEffect(() => {
    if (state === 'open') markInstallPrompt('shown')
  }, [state])

  const handleInstall = async () => {
    const prompt = getCapturedPrompt()
    setState('closed')
    if (!prompt) return
    clearCapturedPrompt()
    try {
      await prompt.prompt()
      const choice = await prompt.userChoice
      markInstallPrompt(choice.outcome === 'accepted' ? 'installed' : 'dismissed')
    } catch {
      markInstallPrompt('dismissed')
    }
  }

  const handleDismiss = () => {
    markInstallPrompt('dismissed')
    setState('closed')
  }

  return (
    <InstallPrompt
      open={state === 'open'}
      mode={mode}
      onInstall={handleInstall}
      onDismiss={handleDismiss}
    />
  )
}

function TourApp({
  tour,
  city,
  cities,
  onCityChange,
  fallbackMessage,
  offlineCity,
  unavailableCity,
}: {
  tour: Tour
  city: CityEntry
  cities: CityEntry[]
  onCityChange: (cityId: string) => void
  fallbackMessage: string | null
  offlineCity: boolean
  unavailableCity: boolean
}) {
  const speechSupported = NarrationEngine.isSupported()

  const {
    phase,
    currentStopIndex,
    currentStop,
    guidance,
    distanceToCurrentStop,

    isAtStop,
    isOffRoute,
    routeLoaded,
    routeError,
    narration,
    safetyNoticeSeen,
    userPosition,
    userAccuracyM,
    audioUnlocked,
    gpsSupported,
    gpsPermission,
    gpsWatching,
    gpsError,
    wakeLock,
    progress,
    rank,
    extraStory,
    extraStoryPlaying,
    extraStoryPaused,
    extraStorySupported,
    startTour,
    startTourAtStop,
    startWithLocation,
    startWithoutLocation,
    enableLocation,
    pauseTour,
    resumeTour,
    stopTour,
    nextStop,
    previousStop,
    jumpToStop,
    playCurrentStop,
    replayCurrentSentence,
    restartCurrentStop,
    narrationProblem,
    retryNarration,
    dismissNarrationProblem,
    dismissSafetyNotice,
    unlockAudio,
    recordQuizCorrect,
    recordChallengeDone,
    playExtraStory,
    pauseExtraStory,
    stopExtraStory,
  } = useTour(tour)

  // FAT-323: the current stop's share card image, built on the device.
  const touring = phase !== 'idle' && phase !== 'completed'
  const getStopCardFiles = useStopCard({
    cityId: city.id,
    cityName: city.name,
    site: new URL(SITE_ORIGIN).host,
    stop: touring ? currentStop : null,
    stopNumber: currentStopIndex + 1,
    totalStops: tour.stops.length,
  })

  const [stopsOpen, setStopsOpen] = useState(false)
  const [endTourConfirming, setEndTourConfirming] = useState<EndTourIntent | null>(null)
  // FAT-293: set by a confirmed "Change city"; once the start screen is back
  // it brings the city picker into view.
  const [openCityPicker, setOpenCityPicker] = useState(false)
  // FAT-214: the start screen comes first, with nothing to dismiss. A
  // first-time walker sees the safety notice only after tapping Start Tour
  // (or a stop's "Start here"); this holds which start they asked for while
  // the notice is open. null = no start pending.
  const [pendingStart, setPendingStart] = useState<{ stopIndex: number | null } | null>(
    null,
  )

  // Begin onboarding (GPS explainer next) from a real tap. Unlocking audio
  // here keeps narration able to play on geofence entry without a second tap.
  const beginStart = (stopIndex: number | null) => {
    setEndTourConfirming(null)
    unlockAudio()
    if (stopIndex === null) {
      startTour()
    } else {
      startTourAtStop(stopIndex)
    }
  }

  const requestStart = (stopIndex: number | null) => {
    // A start-screen narration sample may still be speaking; the tour's own
    // narration takes over from here.
    if (speechSupported && speechSynthesis.speaking) speechSynthesis.cancel()
    if (!safetyNoticeSeen) {
      setPendingStart({ stopIndex })
      return
    }
    beginStart(stopIndex)
  }

  const handleStartTour = () => requestStart(null)

  // A per-stop "Start here" tap walks the same onboarding (safety notice,
  // GPS explainer) before activating at the chosen stop.
  const handleStartAtStop = (index: number) => requestStart(index)

  // Safety notice "Start Tour": remember it was read, then continue the
  // start the walker asked for. "Not now" just closes it; the notice opens
  // again on the next Start until it has been accepted.
  const handleSafetyAccepted = () => {
    const stopIndex = pendingStart?.stopIndex ?? null
    setPendingStart(null)
    dismissSafetyNotice()
    beginStart(stopIndex)
  }

  const handleSafetyCancelled = useCallback(() => setPendingStart(null), [])

  // Jumping mid-tour is also a user gesture; unlock so narration for the new
  // stop can play on geofence entry without a second tap.
  const handleJumpStop = (index: number) => {
    unlockAudio()
    jumpToStop(index)
    setStopsOpen(false)
  }

  const handlePlayPause = () => {
    if (phase === 'paused') {
      unlockAudio()
      resumeTour()
    } else if (phase === 'active') {
      pauseTour()
    }
  }

  const handleRestart = () => {
    stopTour()
  }

  // FAT-210: confirmed "End tour" returns to the city picker mid-walk.
  // stopTour() stops narration and the extra story, clears the GPS watch,
  // releases the wake lock, and sets the phase back to idle.
  // FAT-293: a confirmed "Change city" ends the tour the same way, then
  // shows the city picker.
  const handleEndTour = () => {
    setOpenCityPicker(endTourConfirming === 'change-city')
    setEndTourConfirming(null)
    setStopsOpen(false)
    stopTour()
  }

  useEffect(() => {
    if (!openCityPicker || phase !== 'idle') return
    // Leaving the tour pops its history entry (useTourHistory), and the
    // browser may restore that entry's scroll position; move after it.
    const timer = window.setTimeout(() => {
      setOpenCityPicker(false)
      const heading = document.getElementById('city-cards-heading')
      heading?.scrollIntoView?.({ block: 'start' })
      heading?.focus({ preventScroll: true })
    }, 50)
    return () => window.clearTimeout(timer)
  }, [openCityPicker, phase])

  // FAT-271: browser Back during a tour stays in the app. Mid-walk it opens
  // the same "End tour" confirmation; from the GPS explainer or the
  // completion screen nothing is lost, so it goes straight to the start
  // screen.
  useTourHistory(phase, {
    onBackWhileWalking: () => {
      setStopsOpen(false)
      setEndTourConfirming('end')
      window.scrollTo?.({ top: 0 })
    },
    onBackExit: () => {
      setEndTourConfirming(null)
      setStopsOpen(false)
      stopTour()
    },
  })

  // FAT-215: "Try another city" from the completion screen goes back to
  // the start screen with that city selected.
  const handleTryCity = (cityId: string) => {
    stopTour()
    onCityChange(cityId)
    window.scrollTo?.({ top: 0 })
  }

  const showSafetyNotice = pendingStart !== null && phase === 'idle'

  return (
    <div className="app">
      <main className="shell">
        {/* Safety Notice Modal */}
        <SafetyNotice
          isOpen={showSafetyNotice}
          onDismiss={handleSafetyCancelled}
          onStartTour={handleSafetyAccepted}
        />

        {/* GPS permission onboarding, before any browser prompt */}
        <GpsOnboarding
          isOpen={phase === 'ready'}
          onEnableLocation={startWithLocation}
          onStartWithoutGps={startWithoutLocation}
        />

        {/* Start Screen */}
        {phase === 'idle' && (
          <StartScreen
            tour={tour}
            city={city}
            cities={cities}
            onStartTour={handleStartTour}
            onStartAtStop={handleStartAtStop}
            onCityChange={onCityChange}
            wakeLockSupported={wakeLock.isSupported}
            speechSupported={speechSupported}
            fallbackMessage={fallbackMessage}
            offlineCity={offlineCity}
            unavailableCity={unavailableCity}
          />
        )}

        {/* Active Tour UI */}
        {phase !== 'idle' && phase !== 'completed' && (
          <>
            <TourHeader
              tour={tour}
              currentStopIndex={currentStopIndex}
              phase={phase}
              rank={rank}
            />

            <div className="stops-bar">
              <EndTourControl
                confirming={endTourConfirming}
                onRequestEnd={() => setEndTourConfirming('end')}
                onRequestChangeCity={
                  cities.length > 1
                    ? () => setEndTourConfirming('change-city')
                    : undefined
                }
                onCancel={() => setEndTourConfirming(null)}
                onConfirm={handleEndTour}
              />
              {/* FAT-293: Share and Stops wrap as a pair, so a phone shows
                  End tour / Change city on one row and these on the next. */}
              <div className="stops-bar-actions">
                {currentStop && (
                  <ShareButton
                    key={currentStop.id}
                    label="Share this stop"
                    className="btn btn-secondary share-stop-btn"
                    payload={{
                      title: `Haunted Sidewalks: ${city.name}`,
                      text: stopShareText(
                        currentStop.name,
                        currentStopIndex + 1,
                        tour.stops.length,
                        tour.name,
                      ),
                      url: cityShareUrl(city.id),
                    }}
                    getFiles={getStopCardFiles}
                  />
                )}
                <button
                  className="btn btn-secondary stops-toggle"
                  onClick={() => setStopsOpen(true)}
                  aria-haspopup="dialog"
                  type="button"
                >
                  Stops
                </button>
              </div>
            </div>

            <Map
              tour={tour}
              currentStopIndex={currentStopIndex}
              userPosition={userPosition}
              userAccuracyM={userAccuracyM}
              isAtStop={isAtStop}
              distanceToCurrentStop={distanceToCurrentStop}
            />

            {currentStop && (
              <NavigationPanel
                tour={tour}
                currentStopIndex={currentStopIndex}
                currentStop={currentStop}
                guidance={guidance}
                distanceToNextStopM={distanceToCurrentStop}
                isAtStop={isAtStop}
                isOffRoute={isOffRoute}
                routeLoaded={routeLoaded}
                routeError={routeError}
                gpsSupported={gpsSupported}
                gpsPermission={gpsPermission}
                gpsWatching={gpsWatching}
                gpsAccuracyM={userAccuracyM}
                gpsError={gpsError}
                wakeLock={wakeLock}
                onEnableLocation={enableLocation}
              />
            )}

            <PlaybackControls
              city={tour.city}
              narration={narration}
              currentStop={currentStop}
              phase={phase}
              isAtStop={isAtStop}
              onPlayPause={handlePlayPause}
              onReplay={restartCurrentStop}
              onNextStop={nextStop}
              onPreviousStop={previousStop}
              onPlayCurrentStop={playCurrentStop}
              onReplaySentence={replayCurrentSentence}
              hasNextStop={currentStopIndex < tour.stops.length - 1}
              hasPreviousStop={currentStopIndex > 0}
              audioUnlocked={audioUnlocked}
              narrationProblem={narrationProblem}
              onRetryNarration={retryNarration}
              onDismissNarrationProblem={dismissNarrationProblem}
              extraStory={extraStory}
              extraStoryPlaying={extraStoryPlaying}
              extraStoryPaused={extraStoryPaused}
              extraStorySupported={extraStorySupported}
              onPlayExtraStory={playExtraStory}
              onPauseExtraStory={pauseExtraStory}
              onStopExtraStory={stopExtraStory}
              onQuizCorrect={recordQuizCorrect}
              onChallengeDone={recordChallengeDone}
            />

            {narration && (
              <Transcript
                sentences={narration.getSentences()}
                currentSentenceIndex={narration.getState().currentSentenceIndex}
                isPlaying={narration.getState().isPlaying}
              />
            )}
          </>
        )}

        {/* Completed Screen */}
        {phase === 'completed' && (
          <CompletedScreen
            tour={tour}
            city={city}
            cities={cities}
            onRestart={handleRestart}
            onTryCity={handleTryCity}
            progress={progress}
            rank={rank}
          />
        )}

        <InstallPromptHost phase={phase} currentStopIndex={currentStopIndex} />

        {/* In-tour stop list for jumping to any stop */}
        <StopsSheet
          tour={tour}
          currentStopIndex={currentStopIndex}
          open={stopsOpen}
          onClose={() => setStopsOpen(false)}
          onJumpStop={handleJumpStop}
        />
      </main>

      <footer className="footer">
        <p>
          Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>{' '}
          contributors, available under the Open Database License.
        </p>
      </footer>
    </div>
  )
}

function App() {
  const [tour, setTour] = useState<Tour | null>(null)
  const [city, setCity] = useState<CityEntry | null>(null)
  const [registry, setRegistry] = useState<CityRegistry | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [fallbackMessage, setFallbackMessage] = useState<string | null>(null)
  const [offlineCity, setOfflineCity] = useState(false)
  const [unavailableCity, setUnavailableCity] = useState(false)
  const [offlineNotice, setOfflineNotice] = useState(0)

  const setResult = useCallback((result: LoadTourResult) => {
    setTour(result.tour)
    setCity(result.city)
    setRegistry(result.registry)
    setFallbackMessage(result.fallbackMessage)
    setOfflineCity(result.offlineCity)
    setUnavailableCity(result.unavailableCity)
    setLoadError(null)
    if (result.offlineCity) {
      // FAT-240: an old link (/tours/<id>/ or ?city=<id>) to an offline city
      // must not survive a reload or be shared on; send the walker to the
      // picker at the site root.
      window.history.replaceState(null, '', import.meta.env.BASE_URL)
    }
    // FAT-293: a city that could not be loaded (offline, never opened here)
    // keeps its URL, so a reload once online opens it, and shows its notice
    // by the picker the same way.
    if (result.offlineCity || result.unavailableCity) {
      setOfflineNotice((count) => count + 1)
    }
  }, [])

  // FAT-240: bring the "temporarily offline" notice and the city picker
  // right below it into view, so the walker can choose a city that is open.
  useEffect(() => {
    if (offlineNotice === 0) return
    document
      .getElementById('offline-city-notice')
      ?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [offlineNotice])

  // Load tour data on mount, honoring a `?city=<id>` or `/tours/<id>/` deep link. Setters run in
  // `.then`/`.catch` callbacks, not directly in the effect body.
  useEffect(() => {
    loadTour(cityIdFromLocation(window.location.pathname, window.location.search))
      .then(setResult)
      .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)))
  }, [setResult])

  const handleCityChange = useCallback(
    (cityId: string) => {
      loadTour(cityId)
        .then(setResult)
        .catch((err) => setLoadError(err instanceof Error ? err.message : String(err)))
    },
    [setResult],
  )

  if (loadError) {
    return <ErrorScreen message={loadError} />
  }

  if (!tour || !city || !registry) {
    return <LoadingScreen />
  }

  return (
    <TourApp
      tour={tour}
      city={city}
      cities={registry.cities}
      onCityChange={handleCityChange}
      fallbackMessage={fallbackMessage}
      offlineCity={offlineCity}
      unavailableCity={unavailableCity}
    />
  )
}

export default App
