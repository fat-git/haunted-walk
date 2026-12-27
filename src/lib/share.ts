/**
 * Sharing (FAT-215).
 *
 * Every share uses the city's pre-rendered page (`/tours/<city-id>/`, FAT-213)
 * as its link, so link previews show that city's card image and title. The
 * phone's share sheet (Web Share API) is used where it exists; anywhere else
 * (most desktop browsers) the link is copied to the clipboard instead. If
 * even copying fails, the caller shows the link so it can be copied by hand.
 *
 * Everything the browser provides is passed in, so the fallback order can be
 * tested without a DOM.
 */

import { withBase } from './url'

/** The production origin; used when the page origin is unavailable. */
export const SITE_ORIGIN = 'https://hauntedsidewalks.com'

/** Absolute URL of a city's share page, e.g. https://hauntedsidewalks.com/tours/salem-ma/ */
export function cityShareUrl(
  cityId: string,
  origin: string = currentOrigin(),
  base?: string,
): string {
  const path = withBase(`tours/${cityId}/`, ...(base === undefined ? [] : [base]))
  return `${origin.replace(/\/+$/, '')}${path}`
}

function currentOrigin(): string {
  if (typeof window === 'undefined') return SITE_ORIGIN
  const origin = window.location?.origin
  return origin && origin !== 'null' ? origin : SITE_ORIGIN
}

export interface SharePayload {
  title: string
  text: string
  url: string
}

/** "Stop 3 of 9 on the Salem ghost walk: The Witch House" */
export function stopShareText(
  stopName: string,
  stopNumber: number,
  totalStops: number,
  tourName: string,
): string {
  return `Stop ${stopNumber} of ${totalStops} on ${tourName}: ${stopName}`
}

/** "I walked all 9 stops of Salem, Massachusetts." */
export function completionShareText(totalStops: number, cityName: string): string {
  const stops = totalStops === 1 ? 'the only stop' : `all ${totalStops} stops`
  return `I walked ${stops} of ${cityName}.`
}

/**
 * The browser features sharing uses. `share`/`canShare` mirror
 * `navigator.share`/`navigator.canShare`; `writeText` mirrors
 * `navigator.clipboard.writeText`; `legacyCopy` is the old
 * `document.execCommand('copy')` path for browsers without the async
 * clipboard (it returns whether the copy happened).
 */
export interface ShareEnv {
  share?: (data: ShareData) => Promise<void>
  canShare?: (data: ShareData) => boolean
  writeText?: (text: string) => Promise<void>
  legacyCopy?: (text: string) => boolean
}

/**
 * - `shared`: the share sheet completed.
 * - `cancelled`: the walker closed the share sheet; do nothing.
 * - `copied`: no share sheet (or it failed), so the link was copied.
 * - `failed`: nothing worked; show the link to copy by hand.
 */
export type ShareOutcome = 'shared' | 'cancelled' | 'copied' | 'failed'

function isAbort(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

/** Copy text with the async clipboard, then the legacy path. */
export async function copyText(text: string, env: ShareEnv): Promise<boolean> {
  if (env.writeText) {
    try {
      await env.writeText(text)
      return true
    } catch {
      // Permission denied or not focused: try the legacy path.
    }
  }
  if (env.legacyCopy) {
    try {
      return env.legacyCopy(text)
    } catch {
      return false
    }
  }
  return false
}

/**
 * Share a link: share sheet first, copy-link fallback.
 *
 * `files` (the completion card image) is only offered to the share sheet when
 * `canShare` accepts it; otherwise the link is shared on its own.
 */
export async function shareLink(
  payload: SharePayload,
  env: ShareEnv,
  files?: File[],
): Promise<ShareOutcome> {
  if (env.share) {
    let data: ShareData = { title: payload.title, text: payload.text, url: payload.url }
    if (files && files.length > 0 && env.canShare) {
      const withFiles: ShareData = { ...data, files }
      try {
        if (env.canShare(withFiles)) data = withFiles
      } catch {
        // canShare threw: share without the image.
      }
    }
    const shareable = env.canShare ? safeCanShare(env.canShare, data) : true
    if (shareable) {
      try {
        await env.share(data)
        return 'shared'
      } catch (error) {
        if (isAbort(error)) return 'cancelled'
        // NotAllowedError, a desktop share target that failed, etc.: copy.
      }
    }
  }
  return (await copyText(payload.url, env)) ? 'copied' : 'failed'
}

function safeCanShare(canShare: (data: ShareData) => boolean, data: ShareData): boolean {
  try {
    return canShare(data)
  } catch {
    return false
  }
}

/** The real browser features, bound so they can be called detached. */
export function browserShareEnv(): ShareEnv {
  if (typeof navigator === 'undefined') return {}
  const env: ShareEnv = {}
  if (typeof navigator.share === 'function') {
    env.share = (data) => navigator.share(data)
  }
  if (typeof navigator.canShare === 'function') {
    env.canShare = (data) => navigator.canShare(data)
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    env.writeText = (text) => navigator.clipboard.writeText(text)
  }
  if (typeof document !== 'undefined') {
    env.legacyCopy = (text) => {
      const field = document.createElement('textarea')
      field.value = text
      field.setAttribute('readonly', '')
      field.className = 'visually-hidden-copy'
      document.body.appendChild(field)
      field.select()
      try {
        return document.execCommand('copy')
      } finally {
        field.remove()
      }
    }
  }
  return env
}

/** Short status line for each outcome; null means show nothing. */
export function shareStatusMessage(outcome: ShareOutcome): string | null {
  switch (outcome) {
    case 'copied':
      return 'Link copied. Paste it anywhere to share.'
    case 'failed':
      return "Couldn't copy automatically. Copy this link:"
    default:
      return null
  }
}
