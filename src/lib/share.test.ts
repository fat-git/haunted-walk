/**
 * FAT-215: sharing falls back from the share sheet to copying the link, and
 * from the async clipboard to the legacy copy, and finally to "failed" so
 * the UI shows the link to copy by hand.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  cityShareUrl,
  completionShareText,
  copyText,
  shareLink,
  shareStatusMessage,
  stopShareText,
  type ShareEnv,
} from './share'

const payload = {
  title: 'Haunted Sidewalks: Salem',
  text: 'I walked all 9 stops of Salem.',
  url: 'https://hauntedsidewalks.com/tours/salem-ma/',
}

function abortError() {
  const error = new Error('Share canceled')
  error.name = 'AbortError'
  return error
}

describe('cityShareUrl', () => {
  it('points at the pre-rendered city page so previews use its card', () => {
    expect(cityShareUrl('salem-ma', 'https://hauntedsidewalks.com', '/')).toBe(
      'https://hauntedsidewalks.com/tours/salem-ma/',
    )
  })

  it('handles a trailing slash on the origin and a sub-path base', () => {
    expect(cityShareUrl('salem-ma', 'https://example.org/', '/walk/')).toBe(
      'https://example.org/walk/tours/salem-ma/',
    )
  })
})

describe('share text', () => {
  it('names the stop and its place in the tour', () => {
    expect(stopShareText('The Witch House', 3, 9, 'Salem Witch Trials Walk')).toBe(
      'Stop 3 of 9 on Salem Witch Trials Walk: The Witch House',
    )
  })

  it('says how many stops were walked', () => {
    expect(completionShareText(9, 'Salem')).toBe('I walked all 9 stops of Salem.')
    expect(completionShareText(1, 'Salem')).toBe('I walked the only stop of Salem.')
  })
})

describe('shareLink', () => {
  it('uses the share sheet when there is one', async () => {
    const env: ShareEnv = {
      share: vi.fn().mockResolvedValue(undefined),
      writeText: vi.fn().mockResolvedValue(undefined),
    }
    await expect(shareLink(payload, env)).resolves.toBe('shared')
    expect(env.share).toHaveBeenCalledWith(payload)
    expect(env.writeText).not.toHaveBeenCalled()
  })

  it('does nothing more when the walker closes the share sheet', async () => {
    const env: ShareEnv = {
      share: vi.fn().mockRejectedValue(abortError()),
      writeText: vi.fn().mockResolvedValue(undefined),
    }
    await expect(shareLink(payload, env)).resolves.toBe('cancelled')
    expect(env.writeText).not.toHaveBeenCalled()
  })

  it('copies the link on desktop, where there is no share sheet', async () => {
    const env: ShareEnv = { writeText: vi.fn().mockResolvedValue(undefined) }
    await expect(shareLink(payload, env)).resolves.toBe('copied')
    expect(env.writeText).toHaveBeenCalledWith(payload.url)
  })

  it('copies the link when the share sheet fails for another reason', async () => {
    const notAllowed = new Error('denied')
    notAllowed.name = 'NotAllowedError'
    const env: ShareEnv = {
      share: vi.fn().mockRejectedValue(notAllowed),
      writeText: vi.fn().mockResolvedValue(undefined),
    }
    await expect(shareLink(payload, env)).resolves.toBe('copied')
  })

  it('copies the link when canShare rejects the data', async () => {
    const env: ShareEnv = {
      share: vi.fn(),
      canShare: () => false,
      writeText: vi.fn().mockResolvedValue(undefined),
    }
    await expect(shareLink(payload, env)).resolves.toBe('copied')
    expect(env.share).not.toHaveBeenCalled()
  })

  it('falls back to the legacy copy when the clipboard API refuses', async () => {
    const env: ShareEnv = {
      writeText: vi.fn().mockRejectedValue(new Error('not focused')),
      legacyCopy: vi.fn().mockReturnValue(true),
    }
    await expect(shareLink(payload, env)).resolves.toBe('copied')
    expect(env.legacyCopy).toHaveBeenCalledWith(payload.url)
  })

  it('reports failure when nothing can share or copy', async () => {
    await expect(shareLink(payload, {})).resolves.toBe('failed')
    await expect(
      shareLink(payload, { legacyCopy: () => false, writeText: () => Promise.reject() }),
    ).resolves.toBe('failed')
  })

  it('attaches the card image only when the share sheet accepts files', async () => {
    const file = { name: 'card.png' } as File
    const accepting: ShareEnv = {
      share: vi.fn().mockResolvedValue(undefined),
      canShare: () => true,
    }
    await shareLink(payload, accepting, [file])
    expect(accepting.share).toHaveBeenCalledWith({ ...payload, files: [file] })

    const linkOnly: ShareEnv = {
      share: vi.fn().mockResolvedValue(undefined),
      canShare: (data) => !data.files,
    }
    await shareLink(payload, linkOnly, [file])
    expect(linkOnly.share).toHaveBeenCalledWith(payload)
  })
})

describe('copyText', () => {
  it('survives a legacy copy that throws', async () => {
    await expect(
      copyText('x', {
        legacyCopy: () => {
          throw new Error('no document')
        },
      }),
    ).resolves.toBe(false)
  })
})

describe('shareStatusMessage', () => {
  it('confirms a copy, asks for a manual copy on failure, and is quiet otherwise', () => {
    expect(shareStatusMessage('copied')).toMatch(/Link copied/)
    expect(shareStatusMessage('failed')).toMatch(/Copy this link/)
    expect(shareStatusMessage('shared')).toBeNull()
    expect(shareStatusMessage('cancelled')).toBeNull()
  })
})
