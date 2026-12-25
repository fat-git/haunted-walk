#!/usr/bin/env node
/**
 * Render pre-recorded narration for one or more cities (FAT-227).
 *
 * Maintainer-only and offline: it runs a local open-source TTS model through
 * scripts/tts/render_sentences.py and ffmpeg. It is never run in CI or by the
 * app, so the build stays fast and keyless. Setup: docs/NARRATION_AUDIO.md.
 *
 *   npm run narration:render -- new-orleans-fq          # one city
 *   npm run narration:render -- --all                   # every registry city
 *   npm run narration:render -- salem-ma --force        # re-render everything
 *
 * Output, per city:
 *   public/tours/<city>/audio/<stop-id>/<n>.<format>        stop narration
 *   public/tours/<city>/audio/<stop-id>/extra-<n>.<format>  "one more story"
 *   public/tours/<city>/audio/manifest.json                 sentence hashes
 *
 * Only stops whose sentence hashes changed (or whose files are missing) are
 * re-rendered, so editing one stop does not churn the whole city.
 */

import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  AUDIO_DIR,
  AUDIO_MANIFEST_VERSION,
  MANIFEST_FILE,
  TRACKS,
  expectedSentences,
  readAudioManifest,
  sentenceFile,
} from './narration-audio.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TOURS_DIR = join(ROOT, 'public', 'tours')
const HELPER = join(ROOT, 'scripts', 'tts', 'render_sentences.py')

/**
 * Voices that were auditioned for FAT-227. Every one allows commercial
 * redistribution of its output; licences are recorded in
 * docs/NARRATION_AUDIO.md. DEFAULT_VOICE is the board's choice.
 */
export const VOICES = {
  am_michael: {
    engine: 'kokoro',
    voice: 'am_michael',
    lang: 'en-us',
    speed: 0.92,
    license: 'Apache-2.0 (Kokoro-82M)',
  },
  bm_george: {
    engine: 'kokoro',
    voice: 'bm_george',
    lang: 'en-gb',
    speed: 0.92,
    license: 'Apache-2.0 (Kokoro-82M)',
  },
  af_heart: {
    engine: 'kokoro',
    voice: 'af_heart',
    lang: 'en-us',
    speed: 0.92,
    license: 'Apache-2.0 (Kokoro-82M)',
  },
  piper_joe: {
    engine: 'piper',
    voice: 'en_US-joe-medium',
    lang: 'en-us',
    speed: 1 / 1.1,
    license: 'CC0 dataset, Piper voice (MIT/GPL tooling; output unrestricted)',
  },
}
export const DEFAULT_VOICE = 'am_michael'

/** ffmpeg arguments per output format: mono, speech bitrates, no metadata. */
const ENCODERS = {
  webm: ['-c:a', 'libopus', '-b:a', '56k', '-vbr', 'on', '-f', 'webm'],
  m4a: ['-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', '-f', 'mp4'],
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    stdio: ['pipe', 'inherit', 'inherit'],
    ...options,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${cmd} exited with ${result.status}`)
}

function dirBytes(dir) {
  if (!existsSync(dir)) return 0
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    total += entry.isDirectory() ? dirBytes(path) : statSync(path).size
  }
  return total
}

function stopIsCurrent(cityDir, stop, recorded, formats) {
  for (const track of Object.keys(TRACKS)) {
    const expected = expectedSentences(stop, track)
    const hashes = recorded?.[track] ?? []
    if (expected.length === 0) {
      if (hashes.length > 0) return false
      continue
    }
    if (hashes.length !== expected.length) return false
    for (let i = 0; i < expected.length; i++) {
      if (hashes[i] !== expected[i].hash) return false
      for (const format of formats) {
        if (!existsSync(join(cityDir, sentenceFile(stop.id, track, i, format))))
          return false
      }
    }
  }
  return true
}

function renderStop(cityDir, stop, voice, formats, env) {
  const work = mkdtempSync(join(tmpdir(), 'hw-narration-'))
  try {
    const items = []
    const outputs = []
    for (const track of Object.keys(TRACKS)) {
      expectedSentences(stop, track).forEach((sentence, i) => {
        const wav = join(work, `${TRACKS[track]}${i}.wav`)
        items.push({ text: sentence.text, out: wav })
        outputs.push({ wav, track, i })
      })
    }
    const job = { ...voice, modelDir: env.modelDir, items }
    run(env.python, ['-I', HELPER], {
      input: JSON.stringify(job),
      stdio: ['pipe', 'inherit', 'inherit'],
    })

    const stopDir = join(cityDir, AUDIO_DIR, stop.id)
    rmSync(stopDir, { recursive: true, force: true })
    mkdirSync(stopDir, { recursive: true })
    for (const { wav, track, i } of outputs) {
      for (const format of formats) {
        const out = join(cityDir, sentenceFile(stop.id, track, i, format))
        run(env.ffmpeg, [
          '-loglevel',
          'error',
          '-y',
          '-i',
          wav,
          '-ac',
          '1',
          '-map_metadata',
          '-1',
          '-fflags',
          '+bitexact',
          ...ENCODERS[format],
          out,
        ])
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function writeManifest(audioDir, manifest, carried, keep) {
  const stops = {}
  for (const [id, entry] of Object.entries(carried ?? {})) {
    if (keep.has(id)) stops[id] = entry
  }
  Object.assign(stops, manifest.stops)
  mkdirSync(audioDir, { recursive: true })
  writeFileSync(
    join(audioDir, MANIFEST_FILE),
    `${JSON.stringify({ ...manifest, stops }, null, 2)}\n`,
  )
}

function renderCity(cityId, options, env) {
  const cityDir = join(TOURS_DIR, cityId)
  const tour = JSON.parse(readFileSync(join(cityDir, 'tour.json'), 'utf8'))
  const voice = VOICES[options.voice]
  const previous = options.force ? undefined : readAudioManifest(cityDir)
  const sameVoice =
    previous?.voice?.id === options.voice &&
    previous?.voice?.speed === voice.speed &&
    JSON.stringify(previous?.formats) === JSON.stringify(options.formats)

  const manifest = {
    schemaVersion: AUDIO_MANIFEST_VERSION,
    voice: {
      id: options.voice,
      engine: voice.engine,
      model: voice.voice,
      speed: voice.speed,
      license: voice.license,
    },
    formats: options.formats,
    stops: {},
  }

  const audioDir = join(cityDir, AUDIO_DIR)
  const keep = new Set(tour.stops.map((stop) => stop.id))
  if (existsSync(audioDir)) {
    for (const entry of readdirSync(audioDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !keep.has(entry.name)) {
        rmSync(join(audioDir, entry.name), { recursive: true, force: true })
      }
    }
  }

  for (const stop of tour.stops) {
    const recorded = sameVoice ? previous?.stops?.[stop.id] : undefined
    if (recorded && stopIsCurrent(cityDir, stop, recorded, options.formats)) {
      console.log(`${cityId}/${stop.id}: up to date`)
    } else {
      console.log(`${cityId}/${stop.id}: rendering`)
      renderStop(cityDir, stop, voice, options.formats, env)
    }
    const entry = {}
    for (const track of Object.keys(TRACKS)) {
      const sentences = expectedSentences(stop, track)
      if (sentences.length > 0) entry[track] = sentences.map((s) => s.hash)
    }
    manifest.stops[stop.id] = entry
    // Save after every stop so an interrupted run resumes where it stopped.
    // Stops not processed yet keep their previous entry (same voice only), so
    // they are still re-checked against their files on the next run.
    writeManifest(audioDir, manifest, sameVoice ? previous?.stops : undefined, keep)
  }

  writeManifest(audioDir, manifest, undefined, keep)
  const mb = (dirBytes(audioDir) / 1024 / 1024).toFixed(1)
  console.log(
    `${cityId}: ${tour.stops.length} stops, ${mb} MB of audio (${options.formats.join(' + ')})`,
  )
  return Number(mb)
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      voice: { type: 'string', default: DEFAULT_VOICE },
      formats: { type: 'string', default: 'webm,m4a' },
    },
  })
  if (!VOICES[values.voice]) {
    throw new Error(
      `unknown --voice ${values.voice}; choose one of ${Object.keys(VOICES).join(', ')}`,
    )
  }
  const formats = values.formats.split(',').map((f) => f.trim())
  for (const format of formats) {
    if (!ENCODERS[format])
      throw new Error(`unknown format ${format}; use ${Object.keys(ENCODERS).join(', ')}`)
  }
  const registry = JSON.parse(readFileSync(join(TOURS_DIR, 'index.json'), 'utf8'))
  const cities = values.all ? registry.cities.map((c) => c.id) : positionals
  if (cities.length === 0) throw new Error('name at least one city id, or pass --all')

  const env = {
    python: process.env.HW_TTS_PYTHON ?? 'python3',
    modelDir: process.env.HW_TTS_MODELS ?? join(ROOT, '.tts-models'),
    ffmpeg: process.env.FFMPEG ?? 'ffmpeg',
  }
  let total = 0
  for (const cityId of cities) total += renderCity(cityId, { ...values, formats }, env)
  if (cities.length > 1) console.log(`Total: ${total.toFixed(1)} MB`)
}

main()
