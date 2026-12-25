/**
 * FAT-214: the start-screen "Hear a sample" player.
 *
 * Markup is rendered with react-dom/server (no DOM needed). Playback logic
 * is covered in lib/sample.test.ts with a fake speech engine.
 */
/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { SamplePlayer } from './SamplePlayer'
import { narrationSample } from '../lib/sample'
import type { Tour } from '../types/tour'

const TOUR: Tour = JSON.parse(
  readFileSync(
    new URL('../../public/tours/gettysburg-borough/tour.json', import.meta.url),
    'utf8',
  ),
)
const SAMPLE = narrationSample(TOUR)!

function decode(markup: string): string {
  return markup
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&')
}

function render(props: Partial<Parameters<typeof SamplePlayer>[0]> = {}): string {
  return decode(
    renderToStaticMarkup(<SamplePlayer tour={TOUR} speechSupported={true} {...props} />),
  )
}

describe('SamplePlayer (FAT-214)', () => {
  it('offers a play button with the sample length', () => {
    const markup = render()
    expect(markup).toContain(`Hear a sample (${SAMPLE.seconds} s)`)
    expect(markup).toContain('type="button"')
    expect(markup).toContain('aria-describedby="sample-note"')
  })

  it('keeps the text folded until the sample plays', () => {
    expect(render()).not.toContain(SAMPLE.text)
  })

  it('shows the sample text and where it comes from while it plays', () => {
    const markup = render({ initialStatus: 'playing' })
    expect(markup).toContain(SAMPLE.text)
    expect(markup).toContain(`From stop 1, ${TOUR.stops[0].name}`)
  })

  it('says it needs no location or sign-up', () => {
    expect(render()).toContain('No location or sign-up needed.')
  })

  it('switches to a stop control while playing, with a live status', () => {
    const markup = render({ initialStatus: 'playing' })
    expect(markup).toContain('Stop sample')
    expect(markup).not.toContain('Hear a sample (')
    expect(markup).toContain('role="status"')
    expect(markup).toContain(`Playing a sample from ${TOUR.stops[0].name}…`)
  })

  it('shows a plain-language problem when audio fails', () => {
    const markup = render({ initialStatus: 'error', initialError: 'No sound came out.' })
    expect(markup).toContain('No sound came out.')
    expect(markup).toContain('Hear a sample (')
  })

  it('without speech support: no play button, but the text and a hint', () => {
    const markup = render({ speechSupported: false })
    expect(markup).not.toContain('<button')
    expect(markup).toContain(SAMPLE.text)
    expect(markup).toContain('This browser can’t speak')
  })

  it('never mentions or asks for a permission prompt', () => {
    const markup = render().toLowerCase()
    expect(markup).not.toContain('allow location')
    expect(markup).not.toContain('permission')
  })
})
