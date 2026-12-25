/**
 * Shared rules for pre-recorded narration audio (FAT-227).
 *
 * Each city may ship `public/tours/<city>/audio/manifest.json` plus one audio
 * file per sentence. Sentence boundaries come from the app's own
 * `splitIntoSentences()`, so the transcript highlight and the FAT-221 pauses
 * line up with the files. The manifest stores a short hash of every sentence's
 * text: when narration text changes, the hash no longer matches and
 * `validate:tours` fails until the maintainer re-renders that city.
 *
 * A city without a manifest is valid and plays with Web Speech.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { splitIntoSentences } from '../src/lib/narration.ts'

export const AUDIO_MANIFEST_VERSION = 1
export const AUDIO_DIR = 'audio'
export const MANIFEST_FILE = 'manifest.json'

/** The narration tracks a stop can have, and their file-name prefix. */
export const TRACKS = /** @type {const} */ ({
  narration: '',
  extraStory: 'extra-',
})

export function sentenceHash(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)
}

/** Text of a stop's track, or undefined when the stop has no such track. */
export function trackText(stop, track) {
  if (track === 'narration')
    return typeof stop.narration === 'string' ? stop.narration : undefined
  const text = stop.extraStory?.text
  return typeof text === 'string' && text.trim().length > 0 ? text : undefined
}

/** Sentences (text + hash) the app will play for one track of a stop. */
export function expectedSentences(stop, track) {
  const text = trackText(stop, track)
  if (text === undefined) return []
  return splitIntoSentences(text).map((s) => ({
    text: s.text,
    hash: sentenceHash(s.text),
  }))
}

/** Repo-relative-to-city path of one sentence file. */
export function sentenceFile(stopId, track, index, format) {
  return `${AUDIO_DIR}/${stopId}/${TRACKS[track]}${index}.${format}`
}

export function readAudioManifest(cityDir) {
  const path = join(cityDir, AUDIO_DIR, MANIFEST_FILE)
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8'))
}

/**
 * Check a city's committed audio against its tour. Returns error strings;
 * an empty array means the audio is complete and current (or absent).
 */
export function validateCityAudio(cityId, cityDir, tour) {
  const errors = []
  const label = `public/tours/${cityId}/${AUDIO_DIR}/${MANIFEST_FILE}`
  let manifest
  try {
    manifest = readAudioManifest(cityDir)
  } catch (error) {
    return [
      `${label}: cannot read valid JSON (${error instanceof Error ? error.message : error})`,
    ]
  }
  if (manifest === undefined) return errors
  const fix = `re-render with \`npm run narration:render -- ${cityId}\``

  if (manifest.schemaVersion !== AUDIO_MANIFEST_VERSION) {
    errors.push(`${label}: schemaVersion must be ${AUDIO_MANIFEST_VERSION}`)
    return errors
  }
  const formats = Array.isArray(manifest.formats) ? manifest.formats : []
  if (formats.length === 0) errors.push(`${label}: formats must list at least one format`)
  const stops = manifest.stops && typeof manifest.stops === 'object' ? manifest.stops : {}
  const tourStops = Array.isArray(tour?.stops) ? tour.stops : []
  const tourIds = new Set(tourStops.map((stop) => stop.id))

  for (const id of Object.keys(stops)) {
    if (!tourIds.has(id))
      errors.push(`${label}: stop "${id}" is not in tour.json; ${fix}`)
  }

  for (const stop of tourStops) {
    for (const track of Object.keys(TRACKS)) {
      const expected = expectedSentences(stop, track)
      const recorded = stops[stop.id]?.[track]
      if (expected.length === 0) continue
      if (!Array.isArray(recorded)) {
        errors.push(`${label}: missing ${track} audio for stop "${stop.id}"; ${fix}`)
        continue
      }
      const stale =
        recorded.length !== expected.length ||
        expected.some((sentence, i) => recorded[i] !== sentence.hash)
      if (stale) {
        errors.push(
          `${label}: ${track} audio for stop "${stop.id}" is stale (narration text changed); ${fix}`,
        )
        continue
      }
      for (let i = 0; i < expected.length; i++) {
        for (const format of formats) {
          const file = sentenceFile(stop.id, track, i, format)
          if (!existsSync(join(cityDir, file))) {
            errors.push(`${label}: missing file ${file}; ${fix}`)
          }
        }
      }
    }
  }
  return errors
}
