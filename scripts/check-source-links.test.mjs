import { describe, expect, it } from 'vitest'
import { classifyLinkResult, collectTourUrls } from './check-source-links.mjs'

const headers = (entries = {}) => new Headers(entries)

describe('classifyLinkResult', () => {
  it('fails 404, 410 and a host that does not resolve', () => {
    expect(classifyLinkResult({ status: 404, headers: headers() }).outcome).toBe('dead')
    expect(classifyLinkResult({ status: 410, headers: headers() }).outcome).toBe('dead')
    expect(classifyLinkResult({ errorCode: 'ENOTFOUND' }).outcome).toBe('dead')
  })

  it('flags 403, 429 and bot blocks for a human instead of failing', () => {
    expect(classifyLinkResult({ status: 403, headers: headers() }).outcome).toBe('review')
    expect(classifyLinkResult({ status: 429, headers: headers() }).outcome).toBe('review')
    const challenge = classifyLinkResult({
      status: 503,
      headers: headers({ 'cf-mitigated': 'challenge' }),
    })
    expect(challenge).toEqual({
      outcome: 'review',
      detail: 'HTTP 503, looks like a bot block',
    })
    expect(
      classifyLinkResult({ status: 403, headers: headers(), bodyStart: 'Access Denied' })
        .detail,
    ).toContain('bot block')
  })

  it('flags timeouts, TLS errors and 5xx for review', () => {
    expect(classifyLinkResult({ errorCode: 'TIMEOUT' }).outcome).toBe('review')
    expect(classifyLinkResult({ errorCode: 'EAI_AGAIN' }).outcome).toBe('review')
    expect(classifyLinkResult({ errorCode: 'CERT_HAS_EXPIRED' }).outcome).toBe('review')
    expect(classifyLinkResult({ status: 500, headers: headers() }).outcome).toBe('review')
  })

  it('passes 2xx', () => {
    expect(classifyLinkResult({ status: 200, headers: headers() }).outcome).toBe('ok')
  })
})

describe('collectTourUrls', () => {
  it('collects sources, fun-fact and image source URLs with where they are cited', () => {
    const urls = collectTourUrls(
      {
        stops: [
          {
            id: 'a',
            sources: ['https://example.org/1'],
            funFact: { sourceUrl: 'https://example.org/2' },
            funFacts: [{ sourceUrl: 'https://example.org/3' }],
            images: [{ sourceUrl: 'https://commons.wikimedia.org/wiki/File:X.jpg' }],
          },
        ],
      },
      'tour.json',
    )
    expect(urls.map((entry) => entry.url)).toEqual([
      'https://example.org/1',
      'https://example.org/2',
      'https://example.org/3',
      'https://commons.wikimedia.org/wiki/File:X.jpg',
    ])
    expect(urls[0].where).toBe('tour.json stops[0] a.sources')
  })
})
