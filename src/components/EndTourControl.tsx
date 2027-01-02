/**
 * FAT-210: in-tour "End tour" control.
 *
 * The first tap asks for confirmation, because a stray tap on a walk would
 * otherwise throw away the walker's progress. The second tap ("Yes, end tour")
 * calls `onConfirm`, which the app wires to `useTour().stopTour()`. That stops
 * narration and any extra story, clears the GPS watch, and returns to the start
 * screen with the city picker. So reaching the city list takes two taps.
 *
 * FAT-293: "Change city" goes through the same confirmation, worded for it;
 * after "Yes, change city" the app ends the tour the same way and takes the
 * walker straight to the city picker.
 *
 * The component holds no state; the parent owns `confirming`. That keeps it
 * testable without a DOM.
 */

export const END_TOUR_PROMPT = 'End this tour and go back to the city list?'
export const CHANGE_CITY_PROMPT = 'End this tour and pick another city?'

/** Which confirmation is showing: plain "End tour", or "Change city". */
export type EndTourIntent = 'end' | 'change-city'

interface EndTourControlProps {
  /** The confirmation prompt that is showing, or null for none. */
  confirming: EndTourIntent | null
  /** First tap on "End tour": show its confirmation prompt. */
  onRequestEnd: () => void
  /**
   * First tap on "Change city": show its confirmation prompt. Omit it (for a
   * single-city registry) and the button is not shown.
   */
  onRequestChangeCity?: () => void
  /** "Keep walking": hide the prompt and carry on with the tour. */
  onCancel: () => void
  /** "Yes, …": end the tour; the parent knows which prompt was confirmed. */
  onConfirm: () => void
}

export function EndTourControl({
  confirming,
  onRequestEnd,
  onRequestChangeCity,
  onCancel,
  onConfirm,
}: EndTourControlProps) {
  if (confirming === null) {
    return (
      <>
        <button
          className="btn btn-secondary stops-toggle end-tour-toggle"
          onClick={onRequestEnd}
          type="button"
        >
          End tour
        </button>
        {onRequestChangeCity && (
          <button
            className="btn btn-secondary stops-toggle change-city-toggle"
            onClick={onRequestChangeCity}
            type="button"
          >
            Change city
          </button>
        )}
      </>
    )
  }

  const changingCity = confirming === 'change-city'
  return (
    <div
      className="end-tour-confirm"
      role="alertdialog"
      aria-labelledby="end-tour-prompt"
    >
      <p id="end-tour-prompt" className="end-tour-prompt">
        {changingCity ? CHANGE_CITY_PROMPT : END_TOUR_PROMPT}
      </p>
      <div className="end-tour-actions">
        <button
          className="btn btn-secondary end-tour-cancel"
          onClick={onCancel}
          type="button"
          autoFocus
        >
          Keep walking
        </button>
        <button
          className="btn btn-primary end-tour-yes"
          onClick={onConfirm}
          type="button"
        >
          {changingCity ? 'Yes, change city' : 'Yes, end tour'}
        </button>
      </div>
    </div>
  )
}
