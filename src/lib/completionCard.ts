/**
 * The completion card (FAT-215): "I walked all N stops of <city>", drawn on
 * a canvas in the browser. No outside service, font or image is used, so it
 * works offline and stays within the CSP. The PNG is exported as a `data:`
 * URL (allowed by `img-src`) or a File for the share sheet.
 */

export const CARD_SIZE = 1080

export interface CompletionCardContent {
  /** "I walked all 9 stops of" */
  lead: string
  /** "Salem, Massachusetts" */
  cityName: string
  /** The tour's own name. */
  tourName: string
  /** Playful rank, e.g. "Spirit walker". */
  rank: string
  /** "December 24, 2026" */
  date: string
  /** "hauntedsidewalks.com" */
  site: string
}

export function completionCardContent({
  totalStops,
  cityName,
  tourName,
  rank,
  date,
  site,
}: {
  totalStops: number
  cityName: string
  tourName: string
  rank: string
  date: Date
  site: string
}): CompletionCardContent {
  const lead =
    totalStops === 1 ? 'I walked the only stop of' : `I walked all ${totalStops} stops of`
  return {
    lead,
    cityName,
    tourName,
    rank,
    date: date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }),
    site,
  }
}

/** File name for the saved card, e.g. haunted-sidewalks-salem-ma.png */
export function cardFileName(cityId: string): string {
  return `haunted-sidewalks-${cityId}.png`
}

/**
 * Greedy word wrap. `measure` returns a string's width (canvas
 * `measureText`), so this stays testable without a canvas. A single word
 * wider than `maxWidth` gets a line of its own rather than being cut.
 */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (line && measure(candidate) > maxWidth) {
      lines.push(line)
      line = word
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line)
  return lines
}

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif"
const COLORS = {
  bg: '#0b0b0f',
  raised: '#14141b',
  ink: '#f2eee8',
  muted: '#a8a29b',
  accent: '#f0b45c',
  line: '#26262f',
}

/** Draw the card onto `canvas` (resized to CARD_SIZE square). */
export function drawCompletionCard(
  canvas: HTMLCanvasElement,
  content: CompletionCardContent,
): void {
  const size = CARD_SIZE
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // Night sky with a soft glow behind the moon.
  ctx.fillStyle = COLORS.bg
  ctx.fillRect(0, 0, size, size)
  const glow = ctx.createRadialGradient(820, 230, 20, 820, 230, 420)
  glow.addColorStop(0, 'rgba(240, 180, 92, 0.28)')
  glow.addColorStop(1, 'rgba(240, 180, 92, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, size, size)

  // Crescent moon: a disc, with an offset background-colored disc cut out
  // of it (clipped to the moon so only the crescent remains).
  ctx.save()
  ctx.beginPath()
  ctx.arc(820, 230, 92, 0, Math.PI * 2)
  ctx.fillStyle = COLORS.accent
  ctx.fill()
  ctx.clip()
  ctx.fillStyle = COLORS.bg
  ctx.beginPath()
  ctx.arc(866, 206, 84, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // A few fixed stars (no randomness, so every card looks the same).
  ctx.fillStyle = COLORS.ink
  for (const [x, y, r] of [
    [140, 150, 3],
    [300, 90, 2],
    [520, 170, 2.5],
    [640, 70, 2],
    [960, 420, 2],
    [190, 330, 2],
  ]) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }

  // Frame.
  ctx.strokeStyle = COLORS.line
  ctx.lineWidth = 4
  ctx.strokeRect(40, 40, size - 80, size - 80)

  const left = 100
  const maxWidth = size - left * 2
  ctx.textBaseline = 'alphabetic'

  ctx.fillStyle = COLORS.accent
  ctx.font = `600 34px ${SERIF}`
  ctx.fillText('HAUNTED SIDEWALKS', left, 470)

  ctx.fillStyle = COLORS.muted
  ctx.font = `48px ${SERIF}`
  ctx.fillText(content.lead, left, 560)

  // City name: largest size that fits in at most three lines.
  ctx.fillStyle = COLORS.ink
  let fontSize = 104
  let lines: string[] = []
  for (; fontSize >= 56; fontSize -= 8) {
    ctx.font = `700 ${fontSize}px ${SERIF}`
    lines = wrapText(content.cityName, maxWidth, (s) => ctx.measureText(s).width)
    if (lines.length <= 3 && lines.every((l) => ctx.measureText(l).width <= maxWidth))
      break
  }
  let y = 560 + fontSize * 1.15
  for (const line of lines.slice(0, 3)) {
    ctx.fillText(line, left, y)
    y += fontSize * 1.1
  }

  // Rank and date.
  y = Math.max(y + 20, 880)
  ctx.fillStyle = COLORS.accent
  ctx.font = `italic 40px ${SERIF}`
  ctx.fillText(content.rank, left, y)
  ctx.fillStyle = COLORS.muted
  ctx.font = `32px ${SERIF}`
  ctx.fillText(`${content.date} · ${content.site}`, left, y + 56)
}

/**
 * Export the drawn card as a File (PNG unless `type` says otherwise), or
 * null if the browser can't.
 */
export function canvasToFile(
  canvas: HTMLCanvasElement,
  fileName: string,
  type: 'image/png' | 'image/jpeg' = 'image/png',
  quality?: number,
): Promise<File | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob || typeof File === 'undefined') {
            resolve(null)
            return
          }
          resolve(new File([blob], fileName, { type: blob.type || type }))
        },
        type,
        quality,
      )
    } catch {
      resolve(null)
    }
  })
}
