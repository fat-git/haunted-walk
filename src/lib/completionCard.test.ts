import { describe, expect, it } from 'vitest'
import { cardFileName, completionCardContent, wrapText } from './completionCard'

describe('completionCardContent', () => {
  it('says "I walked all N stops of <city>"', () => {
    const content = completionCardContent({
      totalStops: 9,
      cityName: 'Salem, Massachusetts',
      tourName: 'Salem Witch Trials Walk',
      rank: 'Spirit walker',
      date: new Date(2026, 11, 24),
      site: 'hauntedsidewalks.com',
    })
    expect(`${content.lead} ${content.cityName}`).toBe(
      'I walked all 9 stops of Salem, Massachusetts',
    )
    expect(content.date).toBe('December 24, 2026')
  })
})

describe('wrapText', () => {
  const measure = (s: string) => s.length

  it('wraps on word boundaries', () => {
    expect(wrapText('New Orleans French Quarter', 12, measure)).toEqual([
      'New Orleans',
      'French',
      'Quarter',
    ])
  })

  it('keeps a long word whole on its own line', () => {
    expect(wrapText('a Supercalifragilistic b', 5, measure)).toEqual([
      'a',
      'Supercalifragilistic',
      'b',
    ])
  })

  it('returns no lines for empty text', () => {
    expect(wrapText('  ', 10, measure)).toEqual([])
  })
})

describe('cardFileName', () => {
  it('names the PNG after the city', () => {
    expect(cardFileName('salem-ma')).toBe('haunted-sidewalks-salem-ma.png')
  })
})
