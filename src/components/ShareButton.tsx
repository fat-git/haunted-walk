/**
 * A share button (FAT-215): opens the phone's share sheet, or copies the link
 * where there isn't one. If copying fails too, the link is shown in a
 * read-only field so it can be copied by hand.
 */

import { useState } from 'react'
import {
  browserShareEnv,
  shareLink,
  shareStatusMessage,
  type ShareEnv,
  type ShareOutcome,
  type SharePayload,
} from '../lib/share'

interface ShareButtonProps {
  label: string
  payload: SharePayload
  className?: string
  /** Optional files (the completion card) offered to the share sheet. */
  getFiles?: () => Promise<File[] | undefined>
  /** For tests; defaults to the real browser features. */
  env?: ShareEnv
  /** Initial outcome, for server-rendered tests of each state. */
  initialOutcome?: ShareOutcome | null
}

export function ShareButton({
  label,
  payload,
  className = 'btn btn-secondary',
  getFiles,
  env,
  initialOutcome = null,
}: ShareButtonProps) {
  const [outcome, setOutcome] = useState<ShareOutcome | null>(initialOutcome)
  const [busy, setBusy] = useState(false)

  const handleClick = async () => {
    if (busy) return
    setBusy(true)
    try {
      const files = getFiles ? await getFiles() : undefined
      setOutcome(await shareLink(payload, env ?? browserShareEnv(), files))
    } finally {
      setBusy(false)
    }
  }

  const message = outcome ? shareStatusMessage(outcome) : null

  return (
    <div className="share-control">
      <button
        className={className}
        type="button"
        onClick={handleClick}
        disabled={busy}
        aria-busy={busy}
      >
        {label}
      </button>
      <p className="share-status" role="status" aria-live="polite">
        {message}
      </p>
      {outcome === 'failed' && (
        <input
          className="share-link-field"
          type="url"
          readOnly
          value={payload.url}
          aria-label="Link to share"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  )
}
