/**
 * "Add to Home Screen" prompt (FAT-215).
 *
 * Shown at most once, after the walker finishes their first stop:
 * - where the browser fires `beforeinstallprompt` (Chrome, Edge, Samsung
 *   Internet on Android), the prompt's button opens the browser's own
 *   install dialog;
 * - on iPhone and iPad Safari, which has no install API, it shows the two
 *   Share-menu steps instead;
 * - anywhere else (or when the app is already installed) it never shows.
 *
 * Once shown, it is recorded in localStorage and never shows again, whether
 * the walker installs, dismisses it, or just walks on.
 */

export const INSTALL_PROMPT_STORAGE_KEY = 'haunted-walk:install-prompt'

/** The non-standard event Chromium fires when the app can be installed. */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

export type InstallMode = 'native' | 'ios' | 'none'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function safeStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** True once the prompt has been shown (or dismissed, or used). */
export function installPromptUsed(storage: StorageLike | null = safeStorage()): boolean {
  if (!storage) return false
  try {
    return storage.getItem(INSTALL_PROMPT_STORAGE_KEY) !== null
  } catch {
    return false
  }
}

/** Record why the prompt is finished; it never shows again after this. */
export function markInstallPrompt(
  value: 'shown' | 'dismissed' | 'installed',
  storage: StorageLike | null = safeStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(INSTALL_PROMPT_STORAGE_KEY, value)
  } catch {
    // Storage blocked: the in-memory "already shown" flag still stops repeats
    // for this visit.
  }
}

/** iPhone, iPod, or iPad (iPadOS reports itself as a Mac with touch). */
export function isIos(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1
}

/**
 * Which kind of prompt this browser gets.
 *
 * @param standalone - already running as an installed app.
 * @param hasNativePrompt - a `beforeinstallprompt` event has been captured.
 */
export function installMode({
  standalone,
  hasNativePrompt,
  userAgent,
  maxTouchPoints = 0,
}: {
  standalone: boolean
  hasNativePrompt: boolean
  userAgent: string
  maxTouchPoints?: number
}): InstallMode {
  if (standalone) return 'none'
  if (hasNativePrompt) return 'native'
  if (isIos(userAgent, maxTouchPoints)) return 'ios'
  return 'none'
}

/**
 * Whether to show the prompt now.
 *
 * @param stopsFinished - stops the walker has moved on from this tour run.
 */
export function shouldShowInstallPrompt({
  mode,
  stopsFinished,
  alreadyUsed,
}: {
  mode: InstallMode
  stopsFinished: number
  alreadyUsed: boolean
}): boolean {
  return mode !== 'none' && stopsFinished >= 1 && !alreadyUsed
}

// --- Browser wiring -------------------------------------------------------

let capturedPrompt: BeforeInstallPromptEvent | null = null
let installed = false
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

/**
 * Start listening for `beforeinstallprompt`. Call once at startup: Chromium
 * can fire the event before React mounts, and it fires only once per load.
 */
export function captureInstallPrompt(target: Window = window): void {
  target.addEventListener('beforeinstallprompt', (event) => {
    // Hold the browser's own mini-infobar back; our prompt offers it once,
    // at a better moment.
    event.preventDefault()
    capturedPrompt = event as BeforeInstallPromptEvent
    notify()
  })
  target.addEventListener('appinstalled', () => {
    installed = true
    capturedPrompt = null
    markInstallPrompt('installed')
    notify()
  })
}

export function getCapturedPrompt(): BeforeInstallPromptEvent | null {
  return capturedPrompt
}

export function wasInstalled(): boolean {
  return installed
}

/** The captured prompt can only be used once. */
export function clearCapturedPrompt(): void {
  capturedPrompt = null
  notify()
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Running as an installed app (Android/desktop display mode, or iOS). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone
  if (iosStandalone) return true
  try {
    return window.matchMedia?.('(display-mode: standalone)').matches ?? false
  } catch {
    return false
  }
}
