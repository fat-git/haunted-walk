/**
 * FAT-271: browser Back during a tour.
 *
 * The tour runs on one URL, so without help the browser's Back button leaves
 * the app (to `about:blank` when the tour was opened in a fresh tab). This
 * keeps one extra history entry on the stack while a tour is running:
 *
 * - When the tour starts, `enter()` pushes an entry for the same URL. No
 *   navigation happens, so the GitHub Pages base path and the service worker
 *   are untouched.
 * - Back pops that entry and `popstate()` decides what to do:
 *   - mid-walk (active or paused) the entry is put back and the app asks
 *     "End this tour?" instead of throwing the walk away on a stray swipe;
 *   - otherwise (GPS explainer, completion screen) nothing is lost, so the
 *     app goes straight back to the start screen.
 * - When the tour ends in-app (End tour, Try another city, …), `leave()` pops
 *   the entry itself so the next Back behaves like it would on the start
 *   screen, with no dead duplicate entry left behind.
 * - A reload leaves the marker on the current entry while the app comes back
 *   on the start screen; `init()` clears it.
 *
 * Plain functions over a History-like object, so it is testable without a DOM.
 */

export interface HistoryLike {
  readonly state: unknown
  pushState(data: unknown, unused: string, url?: string | URL | null): void
  replaceState(data: unknown, unused: string, url?: string | URL | null): void
  back(): void
}

export interface TourHistoryHandlers {
  /** Back mid-walk: the tour entry is restored; ask before ending the tour. */
  onBackWhileWalking: () => void
  /** Back when nothing would be lost: end the tour now. */
  onBackExit: () => void
}

export const TOUR_HISTORY_KEY = 'hauntedWalkTour'

function tourToken(state: unknown): string | null {
  if (state && typeof state === 'object' && TOUR_HISTORY_KEY in state) {
    const value = (state as Record<string, unknown>)[TOUR_HISTORY_KEY]
    return typeof value === 'string' ? value : null
  }
  return null
}

export function createTourHistory(history: HistoryLike) {
  let token: string | null = null
  let ignorePops = 0
  let seq = 0

  const push = (value: string) => history.pushState({ [TOUR_HISTORY_KEY]: value }, '')

  return {
    /** On load: drop a tour marker left behind by a reload mid-tour. */
    init() {
      if (token === null && tourToken(history.state) !== null) {
        history.replaceState(null, '')
      }
    },

    /** The tour has started: add the entry Back will pop. Idempotent. */
    enter() {
      if (token !== null) return
      seq += 1
      token = `tour-${seq}`
      push(token)
    },

    /** The tour has ended in-app: remove our entry if it is still current. */
    leave() {
      if (token === null) return
      const current = token
      token = null
      if (tourToken(history.state) === current) {
        ignorePops += 1
        history.back()
      }
    },

    /** Handle a `popstate` event. `walking` = phase is active or paused. */
    popstate(state: unknown, walking: boolean, handlers: TourHistoryHandlers) {
      if (ignorePops > 0) {
        ignorePops -= 1
        return
      }
      if (token === null || tourToken(state) === token) return
      if (walking) {
        push(token)
        handlers.onBackWhileWalking()
      } else {
        token = null
        handlers.onBackExit()
      }
    },

    /** Whether a tour entry is on the stack (for tests). */
    get active() {
      return token !== null
    },
  }
}

export type TourHistory = ReturnType<typeof createTourHistory>
