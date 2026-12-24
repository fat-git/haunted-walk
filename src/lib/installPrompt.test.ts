/**
 * FAT-215: the install prompt shows once, after the first stop, only where
 * the app can be installed, and never again once shown or dismissed.
 */
import { describe, expect, it } from 'vitest'
import {
  INSTALL_PROMPT_STORAGE_KEY,
  installMode,
  installPromptUsed,
  isIos,
  markInstallPrompt,
  shouldShowInstallPrompt,
} from './installPrompt'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  }
}

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const IPAD_DESKTOP_MODE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'
const DESKTOP_FIREFOX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'

describe('isIos', () => {
  it('detects iPhone, and iPad even when it reports itself as a Mac', () => {
    expect(isIos(IPHONE)).toBe(true)
    expect(isIos(IPAD_DESKTOP_MODE, 5)).toBe(true)
    expect(isIos(IPAD_DESKTOP_MODE, 0)).toBe(false)
    expect(isIos(ANDROID_CHROME)).toBe(false)
  })
})

describe('installMode', () => {
  it('uses the browser install dialog when one was captured', () => {
    expect(
      installMode({
        standalone: false,
        hasNativePrompt: true,
        userAgent: ANDROID_CHROME,
      }),
    ).toBe('native')
  })

  it('shows the Share-menu steps on iOS', () => {
    expect(
      installMode({ standalone: false, hasNativePrompt: false, userAgent: IPHONE }),
    ).toBe('ios')
  })

  it('shows nothing where the app cannot be installed, or already is', () => {
    expect(
      installMode({
        standalone: false,
        hasNativePrompt: false,
        userAgent: DESKTOP_FIREFOX,
      }),
    ).toBe('none')
    expect(
      installMode({ standalone: true, hasNativePrompt: true, userAgent: IPHONE }),
    ).toBe('none')
  })
})

describe('shouldShowInstallPrompt', () => {
  it('waits until the first stop is finished', () => {
    expect(
      shouldShowInstallPrompt({ mode: 'native', stopsFinished: 0, alreadyUsed: false }),
    ).toBe(false)
    expect(
      shouldShowInstallPrompt({ mode: 'native', stopsFinished: 1, alreadyUsed: false }),
    ).toBe(true)
    expect(
      shouldShowInstallPrompt({ mode: 'ios', stopsFinished: 3, alreadyUsed: false }),
    ).toBe(true)
  })

  it('never shows where install is not possible', () => {
    expect(
      shouldShowInstallPrompt({ mode: 'none', stopsFinished: 5, alreadyUsed: false }),
    ).toBe(false)
  })

  it('never shows again once used', () => {
    expect(
      shouldShowInstallPrompt({ mode: 'native', stopsFinished: 1, alreadyUsed: true }),
    ).toBe(false)
  })
})

describe('show-once storage', () => {
  it('is unused on a fresh device', () => {
    expect(installPromptUsed(memoryStorage())).toBe(false)
  })

  it.each(['shown', 'dismissed', 'installed'] as const)(
    'stays used after being %s',
    (value) => {
      const storage = memoryStorage()
      markInstallPrompt(value, storage)
      expect(storage.data.get(INSTALL_PROMPT_STORAGE_KEY)).toBe(value)
      expect(installPromptUsed(storage)).toBe(true)
      expect(
        shouldShowInstallPrompt({
          mode: 'native',
          stopsFinished: 1,
          alreadyUsed: installPromptUsed(storage),
        }),
      ).toBe(false)
    },
  )

  it('a dismissal made after "shown" is kept', () => {
    const storage = memoryStorage()
    markInstallPrompt('shown', storage)
    markInstallPrompt('dismissed', storage)
    expect(storage.data.get(INSTALL_PROMPT_STORAGE_KEY)).toBe('dismissed')
    expect(installPromptUsed(storage)).toBe(true)
  })

  it('copes with blocked storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('SecurityError')
      },
    }
    expect(installPromptUsed(blocked)).toBe(false)
    expect(() => markInstallPrompt('dismissed', blocked)).not.toThrow()
    expect(installPromptUsed(null)).toBe(false)
  })
})
