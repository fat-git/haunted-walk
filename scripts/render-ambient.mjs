#!/usr/bin/env node
/**
 * Renders the optional ambient soundscape (FAT-324): a quiet, seamless loop of
 * night wind, a distant bell and soft footsteps that plays between stops.
 *
 * The sound is synthesized here from a seeded random source, so it is our own
 * work with no third-party recording in it, and the same script always
 * produces the same samples. It is dedicated to the public domain (CC0); see
 * public/ambient/CREDITS.md. Like render-narration.mjs it is run by hand and
 * the encoded files are committed; CI never runs it.
 *
 *   npm run ambient:render            # writes public/ambient/*.{webm,m4a}
 *   FFMPEG=/path/to/ffmpeg node scripts/render-ambient.mjs
 *
 * The loop is mixed quiet on purpose (about -34 dBFS RMS). iOS Safari ignores
 * HTMLMediaElement.volume, so the file's own level is what keeps it under the
 * narrator there; src/lib/ambient.ts lowers it further where it can.
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'public', 'ambient')
const NAME = 'night-walk'

const RATE = 24000
/** Loop length in seconds. Every periodic element below divides it evenly. */
const SECONDS = 48
const N = RATE * SECONDS
/** Target loudness of the whole loop. */
const TARGET_RMS_DB = -34

/** Same encoders as narration, at lower bitrates: this is a quiet mono bed. */
const FORMATS = {
  webm: [
    '-c:a',
    'libopus',
    '-b:a',
    '24k',
    '-vbr',
    'on',
    '-application',
    'audio',
    '-f',
    'webm',
  ],
  m4a: ['-c:a', 'aac', '-b:a', '40k', '-movflags', '+faststart', '-f', 'mp4'],
}

/** mulberry32: small, seeded, deterministic PRNG. */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** RBJ biquad, processed in place. */
function biquad(buf, type, freqAt, q) {
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let i = 0; i < buf.length; i++) {
    const w = (2 * Math.PI * freqAt(i)) / RATE
    const alpha = Math.sin(w) / (2 * q)
    const cos = Math.cos(w)
    let b0
    let b1
    let b2
    if (type === 'lowpass') {
      b0 = (1 - cos) / 2
      b1 = 1 - cos
      b2 = b0
    } else if (type === 'highpass') {
      b0 = (1 + cos) / 2
      b1 = -(1 + cos)
      b2 = b0
    } else {
      // band-pass, constant 0 dB peak gain
      b0 = alpha
      b1 = 0
      b2 = -alpha
    }
    const a0 = 1 + alpha
    const a1 = -2 * cos
    const a2 = 1 - alpha
    const x = buf[i]
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    buf[i] = y
  }
}

/** Slow LFO whose period divides the loop, so it is seamless at the wrap. */
function lfo(cycles, phase = 0) {
  return (i) => Math.sin((2 * Math.PI * cycles * i) / N + phase)
}

/**
 * Wind: band-passed noise with a slowly drifting centre and level. Rendered
 * with an extra tail that is cross-faded into the head so the loop has no
 * seam (the filter state at the end differs from the start).
 */
function wind(random) {
  const fade = RATE * 3
  const len = N + fade
  const buf = new Float64Array(len)
  for (let i = 0; i < len; i++) buf[i] = random() * 2 - 1
  const slow = lfo(3, 0.4)
  const gust = lfo(7, 1.9)
  const centre = (i) => 380 + 160 * slow(i % N) + 90 * gust(i % N)
  biquad(buf, 'bandpass', centre, 0.9)
  biquad(buf, 'lowpass', () => 1400, 0.7)
  for (let i = 0; i < len; i++) {
    const level = 0.55 + 0.3 * slow(i % N) + 0.15 * gust(i % N)
    buf[i] *= Math.max(0.15, level)
  }
  const out = new Float64Array(N)
  for (let i = 0; i < N; i++) out[i] = buf[i]
  // Equal-power cross-fade of the tail (N..N+fade) over the head (0..fade).
  for (let i = 0; i < fade; i++) {
    const t = i / fade
    out[i] =
      buf[i] * Math.sin((Math.PI / 2) * t) + buf[N + i] * Math.cos((Math.PI / 2) * t)
  }
  return out
}

/**
 * A distant bell: inharmonic partials with exponential decay, low-passed for
 * distance. Written circularly so a tail that runs past the end wraps to the
 * start of the loop.
 */
function addBell(out, atSeconds, fundamental, gain) {
  const partials = [
    [0.5, 0.55, 9],
    [1.0, 1.0, 6],
    [1.183, 0.6, 4.5],
    [1.506, 0.45, 3.5],
    [2.0, 0.35, 2.6],
    [2.514, 0.22, 1.9],
    [2.662, 0.18, 1.7],
  ]
  const length = RATE * 9
  const strike = new Float64Array(length)
  for (const [ratio, amp, decay] of partials) {
    const f = fundamental * ratio
    for (let i = 0; i < length; i++) {
      const t = i / RATE
      const attack = Math.min(1, t / 0.004)
      strike[i] += amp * attack * Math.exp(-t / decay) * Math.sin(2 * Math.PI * f * t)
    }
  }
  biquad(strike, 'lowpass', () => 1100, 0.7)
  const start = Math.round(atSeconds * RATE)
  for (let i = 0; i < length; i++) out[(start + i) % N] += strike[i] * gain
}

/** One footstep: a short thud plus a little grit, faded by `gain`. */
function addStep(out, random, atSeconds, gain) {
  const length = Math.round(RATE * 0.16)
  const step = new Float64Array(length)
  for (let i = 0; i < length; i++) step[i] = random() * 2 - 1
  biquad(step, 'lowpass', () => 700, 0.8)
  for (let i = 0; i < length; i++) {
    const t = i / RATE
    const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.035)
    const thud = Math.sin(2 * Math.PI * 85 * t) * Math.exp(-t / 0.03)
    step[i] = (step[i] * 0.8 + thud * 0.6) * env
  }
  const start = Math.round(atSeconds * RATE)
  for (let i = 0; i < length; i++) out[(start + i) % N] += step[i] * gain
}

function rms(buf) {
  let sum = 0
  for (const v of buf) sum += v * v
  return Math.sqrt(sum / buf.length)
}

function peak(buf) {
  let p = 0
  for (const v of buf) p = Math.max(p, Math.abs(v))
  return p
}

function normalize(buf, targetRms) {
  const gain = targetRms / rms(buf)
  for (let i = 0; i < buf.length; i++) buf[i] *= gain
}

export function renderAmbient() {
  const random = rng(324)
  const mix = wind(random)
  normalize(mix, 0.5)

  // Two bell strikes, far apart, at different pitches.
  addBell(mix, 9.5, 196, 0.22)
  addBell(mix, 33.0, 174.6, 0.16)

  // A passer-by: ~10 steps fading in and out, twice per loop, off the beat
  // of the bells so the two never pile up.
  for (const [from, count] of [
    [17.0, 10],
    [40.5, 8],
  ]) {
    for (let s = 0; s < count; s++) {
      const shape = Math.sin((Math.PI * (s + 0.5)) / count)
      const jitter = (random() - 0.5) * 0.04
      addStep(mix, random, from + s * 0.56 + jitter, 0.5 * shape * (s % 2 ? 0.85 : 1))
    }
  }

  // Keep rumble and hiss out of the way of the voice band's edges.
  biquad(mix, 'highpass', () => 60, 0.7)
  normalize(mix, 10 ** (TARGET_RMS_DB / 20))
  return mix
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    data.writeInt16LE(Math.round(v * 32767), i * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

function main() {
  const ffmpeg = process.env.FFMPEG ?? 'ffmpeg'
  const samples = renderAmbient()
  const db = (v) => (20 * Math.log10(v)).toFixed(1)
  console.log(
    `rendered ${SECONDS}s: rms ${db(rms(samples))} dBFS, peak ${db(peak(samples))} dBFS`,
  )
  const tmp = mkdtempSync(join(tmpdir(), 'ambient-'))
  try {
    const source = join(tmp, `${NAME}.wav`)
    writeFileSync(source, wav(samples))
    for (const [ext, args] of Object.entries(FORMATS)) {
      const out = join(OUT_DIR, `${NAME}.${ext}`)
      const result = spawnSync(
        ffmpeg,
        ['-y', '-loglevel', 'error', '-i', source, '-map_metadata', '-1', ...args, out],
        { stdio: 'inherit' },
      )
      if (result.status !== 0) throw new Error(`ffmpeg failed for ${ext}`)
      console.log(`wrote ${out}`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
