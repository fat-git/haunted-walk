/**
 * The one-time "Add to Home Screen" prompt (FAT-215). See lib/installPrompt.ts
 * for when it shows. It is a small banner, not a modal: it never takes focus
 * from the tour or blocks the map and narration controls.
 */

import type { InstallMode } from '../lib/installPrompt'

interface InstallPromptProps {
  open: boolean
  mode: InstallMode
  onInstall: () => void
  onDismiss: () => void
}

export const INSTALL_PROMPT_TITLE = 'Keep Haunted Sidewalks on your home screen'

export function InstallPrompt({ open, mode, onInstall, onDismiss }: InstallPromptProps) {
  if (!open || mode === 'none') return null

  return (
    <aside className="install-prompt" aria-labelledby="install-prompt-title">
      <h2 id="install-prompt-title" className="install-prompt-title">
        {INSTALL_PROMPT_TITLE}
      </h2>
      {mode === 'native' ? (
        <p className="install-prompt-text">
          Open it like an app next time. It works offline and takes almost no space.
        </p>
      ) : (
        <ol className="install-prompt-steps">
          <li>
            Tap the <strong>Share</strong> button{' '}
            <span aria-hidden="true" className="ios-share-glyph">
              ⬆︎
            </span>{' '}
            in Safari.
          </li>
          <li>
            Choose <strong>Add to Home Screen</strong>.
          </li>
        </ol>
      )}
      <div className="install-prompt-actions">
        {mode === 'native' && (
          <button className="btn btn-primary" type="button" onClick={onInstall}>
            Add to Home Screen
          </button>
        )}
        <button className="btn btn-secondary" type="button" onClick={onDismiss}>
          {mode === 'native' ? 'Not now' : 'Got it'}
        </button>
      </div>
    </aside>
  )
}
