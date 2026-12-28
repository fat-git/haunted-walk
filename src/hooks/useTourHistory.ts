import { useEffect, useRef, useState } from 'react'
import type { TourPhase } from './useTour'
import { createTourHistory, type TourHistoryHandlers } from '../lib/tourHistory'

/**
 * FAT-271: wire the tour's history entry (see lib/tourHistory) to the tour
 * phase, so browser Back during a tour lands on an in-app screen.
 */
export function useTourHistory(phase: TourPhase, handlers: TourHistoryHandlers) {
  const [tourHistory] = useState(() => createTourHistory(window.history))
  const phaseRef = useRef(phase)
  const handlersRef = useRef(handlers)

  useEffect(() => {
    handlersRef.current = handlers
  })

  useEffect(() => {
    phaseRef.current = phase
    if (phase === 'idle') {
      tourHistory.leave()
    } else {
      tourHistory.enter()
    }
  }, [phase, tourHistory])

  useEffect(() => {
    tourHistory.init()
    const onPopState = (event: PopStateEvent) => {
      const walking = phaseRef.current === 'active' || phaseRef.current === 'paused'
      tourHistory.popstate(event.state, walking, handlersRef.current)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [tourHistory])
}
