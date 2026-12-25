/**
 * Safety notice modal shown the first time a walker taps Start Tour (FAT-214:
 * no longer on page load, so the start screen comes first).
 *
 * "Start Tour" accepts it and continues to the GPS explainer; "Not Now",
 * Escape, or closing the dialog cancels the start and returns to the start
 * screen without marking the notice as read.
 *
 * Warns about traffic, screen attention, and recommends groups at night.
 */

import { useEffect, useRef } from 'react'

interface SafetyNoticeProps {
  isOpen: boolean
  onDismiss: () => void
  onStartTour: () => void
}

export function SafetyNotice({ isOpen, onDismiss, onStartTour }: SafetyNoticeProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const previousActiveElement = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!isOpen) return

    const dialog = dialogRef.current
    if (!dialog) return

    previousActiveElement.current = document.activeElement as HTMLElement
    dialog.showModal()
    dialog.focus()
    // Open at the top: the autofocused button would otherwise scroll a tall
    // dialog on a small phone past its title (FAT-211 F3, 320x568).
    dialog.scrollTop = 0

    const handleClose = () => {
      onDismiss()
    }

    dialog.addEventListener('close', handleClose)
    return () => {
      dialog.removeEventListener('close', handleClose)
      dialog.close()
      // Back to the button that opened it (still there after "Not Now").
      const opener = previousActiveElement.current
      if (opener?.isConnected) opener.focus()
    }
  }, [isOpen, onDismiss])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onDismiss()
    }
  }

  if (!isOpen) return null

  return (
    <dialog
      ref={dialogRef}
      className="safety-notice"
      onKeyDown={handleKeyDown}
      role="alertdialog"
      aria-labelledby="safety-title"
      aria-describedby="safety-description"
    >
      <div className="safety-content">
        <h2 id="safety-title">Safety First</h2>

        <div id="safety-description" className="safety-body">
          <p>
            <strong>Watch traffic.</strong> You are walking on real streets with real
            vehicles. Cross at crosswalks. Look up from your phone.
          </p>

          <p>
            <strong>Don't walk and read.</strong> Stop moving before reading the
            transcript or interacting with the screen.
          </p>

          <p>
            <strong>Best in groups at night.</strong> This is a ghost tour after dark.
            Bring a friend. Stay on well-lit sidewalks.
          </p>

          <p>
            <strong>Your location stays on your device.</strong> No accounts, no ads, no
            cookies. We count anonymous page visits with Cloudflare Web Analytics.
          </p>

          <p>
            <strong>Screen stays awake.</strong> The app requests a wake lock so GPS keeps
            running. Your screen won't dim during the tour.
          </p>
        </div>

        <div className="safety-actions">
          <button className="btn btn-secondary" onClick={onDismiss} type="button">
            Not Now
          </button>
          <button
            className="btn btn-primary"
            onClick={onStartTour}
            type="button"
            autoFocus
          >
            Start Tour
          </button>
        </div>
      </div>
    </dialog>
  )
}
