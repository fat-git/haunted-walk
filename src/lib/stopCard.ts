/**
 * The per-stop share card (FAT-323): a 1080x1920 story-format image of the
 * current stop, drawn on a canvas in the browser like the completion card
 * (`completionCard.ts`). It uses the stop's own licensed photo (same origin,
 * so the canvas stays exportable) with its credit printed on the card, the
 * stop name, the city, a one-line hook taken from the stop's existing fun
 * fact, and the Haunted Sidewalks wordmark. No outside service, font or image
 * is used, and nothing about the walker (their location included) goes on it.
 */

import type { FunFact, Image as TourImage, TourStop } from '../types/tour'
import { formatLicense } from './cityCard'
import { wrapText } from './completionCard'

export const STOP_CARD_WIDTH = 1080
export const STOP_CARD_HEIGHT = 1920

export interface StopCardContent {
  /** "Stop 3 of 9 · Salem, Massachusetts" */
  kicker: string
  /** The stop's name. */
  stopName: string
  /** One line from the stop's fun fact; null when the stop has none. */
  hook: string | null
  /** "Photo: Jane Doe, CC BY-SA 4.0"; null when there is no photo. */
  credit: string | null
  /** "hauntedsidewalks.com" */
  site: string
  /** The stop photo, or null to draw the night-sky background instead. */
  image: TourImage | null
}

/**
 * The card's hook: the stop's first fun fact that is documented history, or,
 * if it only has legends, the first legend with the stop's legend label in
 * front so a story is never passed off as fact. The text is used as written.
 */
export function stopHook(stop: TourStop): string | null {
  const facts: FunFact[] = [
    ...(stop.funFact ? [stop.funFact] : []),
    ...(stop.funFacts ?? []),
  ].filter((f) => f.text.trim())
  const fact = facts.find((f) => f.kind === 'fact')
  if (fact) return fact.text.trim()
  const legend = facts[0]
  if (legend) return `${stop.legendLabel ?? 'Legend'}: ${legend.text.trim()}`
  return null
}

/** "Photo: Jane Doe, CC BY-SA 4.0" */
export function photoCredit(image: TourImage): string {
  return `Photo: ${image.credit}, ${formatLicense(image.license)}`
}

export function stopCardContent({
  stop,
  stopNumber,
  totalStops,
  cityName,
  site,
}: {
  stop: TourStop
  stopNumber: number
  totalStops: number
  cityName: string
  site: string
}): StopCardContent {
  const image = stop.images?.[0] ?? null
  return {
    kicker: `Stop ${stopNumber} of ${totalStops} · ${cityName}`,
    stopName: stop.name,
    hook: stopHook(stop),
    credit: image ? photoCredit(image) : null,
    site,
    image,
  }
}

/** File name for the card, e.g. haunted-sidewalks-salem-ma-witch-house.jpg */
export function stopCardFileName(cityId: string, stopId: string): string {
  return `haunted-sidewalks-${cityId}-${stopId}.jpg`
}

/**
 * The source rectangle that fills `dstW`x`dstH` with the image without
 * stretching it (CSS `object-fit: cover`, centered).
 */
export function coverCrop(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(dstW / srcW, dstH / srcH)
  const sw = dstW / scale
  const sh = dstH / scale
  return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh }
}

/**
 * Fit `text` in at most `maxLines` lines of `maxWidth`, trying font sizes
 * from `from` down to `to`. At the smallest size, lines past `maxLines` are
 * dropped and the last kept line ends in an ellipsis.
 */
export function fitLines(
  text: string,
  maxWidth: number,
  maxLines: number,
  sizes: { from: number; to: number; step: number },
  measureAt: (size: number) => (s: string) => number,
): { size: number; lines: string[] } {
  for (let size = sizes.from; size >= sizes.to; size -= sizes.step) {
    const measure = measureAt(size)
    const lines = wrapText(text, maxWidth, measure)
    if (lines.length <= maxLines && lines.every((l) => measure(l) <= maxWidth)) {
      return { size, lines }
    }
  }
  // Nothing fit: use the smallest size and cut the text.
  const size = sizes.to
  const measure = measureAt(size)
  let lines = wrapText(text, maxWidth, measure)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    let last = `${kept[maxLines - 1]}…`
    while (measure(last) > maxWidth && last.includes(' ')) {
      last = `${last.slice(0, last.lastIndexOf(' '))}…`
    }
    kept[maxLines - 1] = last
    lines = kept
  }
  return { size, lines }
}

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif"
const COLORS = {
  bg: '#0b0b0f',
  ink: '#f2eee8',
  muted: '#a8a29b',
  accent: '#f0b45c',
  line: '#26262f',
}

/** Height of the photo band at the top of the card. */
const PHOTO_HEIGHT = 1120

function drawNightSky(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const glow = ctx.createRadialGradient(800, 420, 20, 800, 420, 520)
  glow.addColorStop(0, 'rgba(240, 180, 92, 0.28)')
  glow.addColorStop(1, 'rgba(240, 180, 92, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, h)

  // Crescent moon, as on the completion card.
  ctx.save()
  ctx.beginPath()
  ctx.arc(800, 420, 120, 0, Math.PI * 2)
  ctx.fillStyle = COLORS.accent
  ctx.fill()
  ctx.clip()
  ctx.fillStyle = COLORS.bg
  ctx.beginPath()
  ctx.arc(860, 388, 110, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  ctx.fillStyle = COLORS.ink
  for (const [x, y, r] of [
    [140, 260, 3],
    [320, 180, 2],
    [520, 320, 2.5],
    [640, 150, 2],
    [960, 700, 2],
    [200, 560, 2],
    [420, 780, 2],
  ]) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }
}

/**
 * Draw the card onto `canvas` (resized to 1080x1920). `photo` is the loaded
 * stop image; without it the card gets the night-sky background and no
 * photo credit.
 */
export function drawStopCard(
  canvas: HTMLCanvasElement,
  content: StopCardContent,
  photo: HTMLImageElement | null,
): void {
  const w = STOP_CARD_WIDTH
  const h = STOP_CARD_HEIGHT
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, w, h)

  const hasPhoto = !!photo && photo.naturalWidth > 0 && photo.naturalHeight > 0
  if (photo && hasPhoto) {
    const { sx, sy, sw, sh } = coverCrop(
      photo.naturalWidth,
      photo.naturalHeight,
      w,
      PHOTO_HEIGHT,
    )
    ctx.drawImage(photo, sx, sy, sw, sh, 0, 0, w, PHOTO_HEIGHT)
    // Darken the top for the wordmark and fade the bottom into the text panel.
    const top = ctx.createLinearGradient(0, 0, 0, 320)
    top.addColorStop(0, 'rgba(11, 11, 15, 0.85)')
    top.addColorStop(0.5, 'rgba(11, 11, 15, 0.55)')
    top.addColorStop(1, 'rgba(11, 11, 15, 0)')
    ctx.fillStyle = top
    ctx.fillRect(0, 0, w, 320)
    const fade = ctx.createLinearGradient(0, PHOTO_HEIGHT - 420, 0, PHOTO_HEIGHT)
    fade.addColorStop(0, 'rgba(11, 11, 15, 0)')
    fade.addColorStop(1, 'rgba(11, 11, 15, 1)')
    ctx.fillStyle = fade
    ctx.fillRect(0, PHOTO_HEIGHT - 420, w, 420)
  } else {
    drawNightSky(ctx, w, h)
  }

  const left = 90
  const maxWidth = w - left * 2
  ctx.textBaseline = 'alphabetic'

  // Wordmark.
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
  ctx.shadowBlur = 12
  ctx.fillStyle = COLORS.accent
  ctx.font = `600 40px ${SERIF}`
  ctx.fillText('HAUNTED SIDEWALKS', left, 140)
  ctx.restore()

  const measureAt = (font: (size: number) => string) => (size: number) => {
    ctx.font = font(size)
    return (s: string) => ctx.measureText(s).width
  }

  // Stop number and city.
  let y = hasPhoto ? PHOTO_HEIGHT - 40 : 1000
  const kicker = fitLines(
    content.kicker,
    maxWidth,
    2,
    { from: 44, to: 32, step: 4 },
    measureAt((s) => `${s}px ${SERIF}`),
  )
  ctx.fillStyle = COLORS.accent
  ctx.font = `${kicker.size}px ${SERIF}`
  for (const line of kicker.lines) {
    ctx.fillText(line, left, y)
    y += kicker.size * 1.25
  }

  // Stop name: largest size that fits in three lines.
  const name = fitLines(
    content.stopName,
    maxWidth,
    3,
    { from: 104, to: 60, step: 8 },
    measureAt((s) => `700 ${s}px ${SERIF}`),
  )
  ctx.fillStyle = COLORS.ink
  ctx.font = `700 ${name.size}px ${SERIF}`
  y += name.size * 0.95
  for (const line of name.lines) {
    ctx.fillText(line, left, y)
    y += name.size * 1.1
  }

  // Hook.
  if (content.hook) {
    // Keep the hook clear of the footer: fewer lines if the name ran long.
    y += 30
    const bottom = h - 240
    let hook = { size: 0, lines: [] as string[] }
    for (let maxLines = 6; maxLines >= 1; maxLines--) {
      hook = fitLines(
        content.hook,
        maxWidth,
        maxLines,
        { from: 46, to: 34, step: 4 },
        measureAt((s) => `italic ${s}px ${SERIF}`),
      )
      if (y + (hook.lines.length - 1) * hook.size * 1.3 <= bottom) break
    }
    ctx.fillStyle = COLORS.muted
    ctx.font = `italic ${hook.size}px ${SERIF}`
    for (const line of hook.lines) {
      ctx.fillText(line, left, y)
      y += hook.size * 1.3
    }
  }

  // Footer: site, then the photo credit (only when the photo is drawn).
  ctx.strokeStyle = COLORS.line
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(left, h - 190)
  ctx.lineTo(w - left, h - 190)
  ctx.stroke()

  ctx.fillStyle = COLORS.ink
  ctx.font = `600 38px ${SERIF}`
  ctx.fillText(content.site, left, h - 120)

  if (hasPhoto && content.credit) {
    const credit = fitLines(
      content.credit,
      maxWidth,
      1,
      { from: 28, to: 22, step: 2 },
      measureAt((s) => `${s}px ${SERIF}`),
    )
    ctx.fillStyle = COLORS.muted
    ctx.font = `${credit.size}px ${SERIF}`
    ctx.fillText(credit.lines[0] ?? '', left, h - 70)
  }
}

/** Load a same-origin image for the canvas; null if it fails. */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null)
      return
    }
    const img = new window.Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}
