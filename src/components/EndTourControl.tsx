/**
 * FAT-210: in-tour "End tour" control.
 *
 * The first tap asks for confirmation, because a stray tap on a walk would
 * otherwise throw away the walker's progress. The second tap ("Yes, end tour")
 * calls `onConfirm`, which the app wires to `useTour().stopTour()`. That stops
 * narration and any extra story, clears the GPS watch, and returns to the start
 * screen with the city picker. So reaching the city list takes two taps.
 *
 * The component holds no state; the parent owns `confirming`. That keeps it
 * testable without a DOM.
 */

export const END_TOUR_PROMPT = 'End this tour and go back to the city list?'

interface EndTourControlProps {
  /** Whether the confirmation prompt is showing. */
  confirming: boolean
  /** First tap: show the confirmation prompt. */
  onRequestEnd: () => void
  /** "Keep walking": hide the prompt and carry on with the tour. */
  onCancel: () => void
  /** "Yes, end tour": end the tour and return to the city list. */
  onConfirm: () => void
}

export function EndTourControl({
  confirming,
  onRequestEnd,
  onCancel,
  onConfirm,
}: EndTourControlProps) {
  if (!confirming) {
    return (
      <button
        className="btn btn-secondary stops-toggle end-tour-toggle"
        onClick={onRequestEnd}
        type="button"
      >
        End tour
      </button>
    )
  }

  return (
    <div
      className="end-tour-confirm"
      role="alertdialog"
      aria-labelledby="end-tour-prompt"
    >
      <p id="end-tour-prompt" className="end-tour-prompt">
        {END_TOUR_PROMPT}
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
          Yes, end tour
        </button>
      </div>
    </div>
  )
}
