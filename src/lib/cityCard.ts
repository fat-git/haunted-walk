/**
 * Text helpers for the start-screen city cards (FAT-214).
 */

import type { CityCard } from '../types/tour'

/**
 * Free, no account, offline once started, no ad tracking: all true of the app.
 * "No tracking" was dropped in FAT-248 when Cloudflare Web Analytics (cookieless,
 * aggregate page-view counts) was enabled. "Works offline" became "Offline once
 * started" in FAT-249: only the pilot city is precached; any other city's data
 * and narration are cached when its tour starts, and map tiles and photos only
 * once viewed (OFFLINE_NOTE says so). Keep these claims literally true.
 */
export const TRUST_POINTS = [
  'Free',
  'No account',
  'Offline once started',
  'No ad tracking',
] as const

/**
 * FAT-249: the detail behind "Offline once started", shown under the Start
 * button. OSM's tile policy forbids prefetching tiles, so unviewed map areas
 * genuinely need signal; do not promise an offline map.
 */
export const OFFLINE_NOTE =
  'Offline: start the tour while you have signal and it keeps working if you lose it. Map areas and photos you have not viewed yet need a connection.'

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
