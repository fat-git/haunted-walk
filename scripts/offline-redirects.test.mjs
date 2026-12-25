import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildRedirectsFile, offlineRedirectRules } from './offline-redirects.mjs'

describe('offline city redirects (FAT-240)', () => {
  it('redirects pages, data and share image of an offline city', () => {
    expect(offlineRedirectRules(['salem-ma'])).toEqual([
      '/tours/salem-ma /?city=salem-ma 302',
      '/tours/salem-ma/* /?city=salem-ma 302',
      '/og/salem-ma.jpg /og/site.jpg 302',
    ])
  })

  it('writes nothing when no city is offline', () => {
    expect(buildRedirectsFile([])).toBe('')
    expect(buildRedirectsFile(undefined)).toBe('')
  })

  it('rejects an id that could inject another rule', () => {
    expect(() => offlineRedirectRules(['a /x 200'])).toThrow(/kebab-case/)
  })

  it('covers every offline city in the shipped registry and no live one', () => {
    const registry = JSON.parse(
      readFileSync(new URL('../public/tours/index.json', import.meta.url), 'utf8'),
    )
    const file = buildRedirectsFile(registry.offline)
    for (const id of registry.offline) expect(file).toContain(`/tours/${id}/* `)
    for (const city of registry.cities) expect(file).not.toContain(`/tours/${city.id}`)
  })
})
