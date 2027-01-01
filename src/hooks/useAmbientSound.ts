/**
 * FAT-324: drives the optional ambient loop from tour state.
 * See src/lib/ambient.ts for the rules.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AmbientPlayer,
  ambientTarget,
  loadAmbientPreference,
  saveAmbientPreference,
} from '../lib/ambient'

interface UseAmbientSoundArgs {
  /** A walk is in progress and not paused. */
  walking: boolean
  /**
   * Narration or the extra story is playing. The narration engines' state is
   * not React state, so this is polled while the loop is on.
   */
  isNarrating: () => boolean
}

/** How often to re-check narration while ambient sound is on. */
const NARRATION_POLL_MS = 250

export interface AmbientSoundControls {
  enabled: boolean
  supported: boolean
  /** Call from the toggle's click handler (a tap is needed to start audio). */
  toggle: () => void
}

export function useAmbientSound({
  walking,
  isNarrating,
}: UseAmbientSoundArgs): AmbientSoundControls {
  const [enabled, setEnabled] = useState(loadAmbientPreference)
  const [player] = useState(() => new AmbientPlayer())
  const enabledRef = useRef(enabled)
  const isNarratingRef = useRef(isNarrating)
  const [narrating, setNarrating] = useState(false)

  useEffect(() => {
    isNarratingRef.current = isNarrating
  })

  useEffect(() => {
    if (!enabled || !walking) return
    const timer = setInterval(
      () => setNarrating(isNarratingRef.current()),
      NARRATION_POLL_MS,
    )
    return () => clearInterval(timer)
  }, [enabled, walking])

  const target = ambientTarget({
    enabled,
    walking,
    narrating,
    volumeControllable: player.volumeControllable,
  })

  useEffect(() => {
    player.apply(target)
  }, [player, target])

  useEffect(() => {
    if (enabled) player.warmCache()
  }, [player, enabled])

  // Autoplay may have been blocked (e.g. the preference was on after a
  // reload and no tap has happened yet). Any tap retries.
  useEffect(() => {
    if (target === 'off' || typeof document === 'undefined') return
    const retry = () => player.prime()
    document.addEventListener('pointerdown', retry, { passive: true })
    return () => document.removeEventListener('pointerdown', retry)
  }, [player, target])

  useEffect(() => () => player.dispose(), [player])

  const toggle = useCallback(() => {
    const next = !enabledRef.current
    enabledRef.current = next
    saveAmbientPreference(next)
    setEnabled(next)
    // Start (or stop) inside the tap itself, so iOS allows playback.
    player.apply(
      ambientTarget({
        enabled: next,
        walking,
        narrating: isNarratingRef.current(),
        volumeControllable: player.volumeControllable,
      }),
    )
  }, [player, walking])

  return { enabled, supported: player.supported, toggle }
}
