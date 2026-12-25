/**
 * Text helpers for the start-screen city cards (FAT-214).
 */

import type { CityCard } from '../types/tour'

/**
 * Free, no account, works offline, no ad tracking: all true of the app.
 * "No tracking" was dropped in FAT-248 when Cloudflare Web Analytics (cookieless,
 * aggregate page-view counts) was enabled. Keep these claims literally true.
 */
export const TRUST_POINTS = [
  'Free',
  'No account',
  'Works offline',
  'No ad tracking',
] as const

/** "9 stops · 1.5 mi (2.4 km) · about 40 min" */
export function formatCardStats(card: CityCard): string {
  const stops = `${card.stops} ${card.stops === 1 ? 'stop' : 'stops'}`
  return `${stops} · ${card.distanceMi} mi (${card.distanceKm} km) · about ${card.minutes} min`
}

/** "CC-BY-SA-4.0" → "CC BY-SA 4.0"; "PD" → "public domain". */
export function formatLicense(license: string): string {
  if (license === 'PD') return 'public domain'
  if (license === 'CC0') return 'CC0'
  const match = /^CC-(BY(?:-SA)?)-(\d\.\d)$/.exec(license)
  return match ? `CC ${match[1]} ${match[2]}` : license
}
