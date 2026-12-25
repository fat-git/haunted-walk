import { describe, expect, it } from 'vitest'
import {
  findDuplicateAddresses,
  findRepeatedSentences,
  normalizeAddress,
  normalizeSentence,
  splitSentences,
} from './content-checks.mjs'

const filler = 'The documented history here is clear and well sourced.'

function tour(stops) {
  return { stops: stops.map((stop, index) => ({ id: `stop-${index}`, ...stop })) }
}

describe('findRepeatedSentences', () => {
  it('fails a sentence repeated in two stops, ignoring case, spacing and quotes', () => {
    const errors = findRepeatedSentences(
      tour([
        { narration: `Built in 1675. ${filler}` },
        { narration: `Built in 1700.   ${filler.toUpperCase().replace('.', '!')}` },
      ]),
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('repeated in 2 stops (stop-0, stop-1)')
  })

  it('looks at extraStory, lookFor and fun facts too', () => {
    const errors = findRepeatedSentences(
      tour([{ extraStory: { text: filler } }, { funFacts: [{ text: filler }] }]),
    )
    expect(errors[0]).toContain('tour.stops[0].extraStory.text')
  })

  it('passes short stock lines and repeats inside one stop', () => {
    expect(
      findRepeatedSentences(
        tour([
          { narration: 'We stay on the public sidewalk. Look up.' },
          { narration: 'We stay on the public sidewalk. Look up.' },
          { narration: `${filler} ${filler}` },
        ]),
      ),
    ).toEqual([])
  })

  it('treats curly and straight apostrophes as the same', () => {
    expect(normalizeSentence('It’s the “same” sentence.')).toBe(
      normalizeSentence('it\'s the "same" sentence'),
    )
  })

  it('splits sentences on terminal punctuation followed by a capital', () => {
    expect(splitSentences('One. Two! "Three?" Four')).toEqual([
      'One.',
      'Two!',
      '"Three?"',
      'Four',
    ])
    expect(splitSentences('St. Louis is here.')).toEqual(['St.', 'Louis is here.'])
  })
})

describe('findDuplicateAddresses', () => {
  it('fails the same address on two stops, across abbreviations', () => {
    const errors = findDuplicateAddresses(
      tour([
        { address: '329 Abercorn St, Savannah, GA 31401' },
        { address: '329 Abercorn Street, Savannah, GA 31401' },
      ]),
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('tour.stops[1].address')
  })

  it('passes different numbers on one street', () => {
    expect(
      findDuplicateAddresses(
        tour([
          { address: '15 Charter Street, Salem' },
          { address: '21 Charter Street, Salem' },
        ]),
      ),
    ).toEqual([])
  })

  it('normalises abbreviations', () => {
    expect(normalizeAddress('117 Baltimore St., N. Side')).toBe(
      '117 baltimore street north side',
    )
  })
})
