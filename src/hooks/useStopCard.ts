/**
 * The current stop's share card as a File (FAT-323), for `ShareButton`'s
 * `getFiles`.
 *
 * The card is built as soon as the stop becomes current, not on tap: the
 * share sheet needs the tap's user activation, and loading the photo and
 * encoding the image after the tap can use it up. If the walker taps before
 * the card is ready, `getFiles` waits for it. Anything that fails (no canvas,
 * photo didn't load, encoding unsupported) gives no file, and the button
 * shares the link on its own.
 */

import { useCallback, useEffect, useRef } from 'react'
import type { TourStop } from '../types/tour'
import { canvasToFile } from '../lib/completionCard'
import { imageUrl } from '../lib/tourPaths'
import {
  drawStopCard,
  loadImage,
  stopCardContent,
  stopCardFileName,
} from '../lib/stopCard'

interface UseStopCardArgs {
  cityId: string
  cityName: string
  site: string
  stop: TourStop | null
  stopNumber: number
  totalStops: number
}

export async function buildStopCardFile({
  cityId,
  cityName,
  site,
  stop,
  stopNumber,
  totalStops,
}: UseStopCardArgs & { stop: TourStop }): Promise<File | null> {
  if (typeof document === 'undefined') return null
  try {
    const content = stopCardContent({ stop, stopNumber, totalStops, cityName, site })
    const photo = content.image
      ? await loadImage(imageUrl(cityId, content.image.src))
      : null
    const canvas = document.createElement('canvas')
    if (!canvas.getContext) return null
    drawStopCard(canvas, content, photo)
    return await canvasToFile(
      canvas,
      stopCardFileName(cityId, stop.id),
      'image/jpeg',
      0.9,
    )
  } catch {
    return null
  }
}

export function useStopCard(args: UseStopCardArgs): () => Promise<File[] | undefined> {
  const { cityId, cityName, site, stop, stopNumber, totalStops } = args
  const pending = useRef<Promise<File | null> | null>(null)

  useEffect(() => {
    if (!stop) {
      pending.current = null
      return
    }
    pending.current = buildStopCardFile({
      cityId,
      cityName,
      site,
      stop,
      stopNumber,
      totalStops,
    })
  }, [cityId, cityName, site, stop, stopNumber, totalStops])

  return useCallback(async () => {
    const file = await pending.current
    return file ? [file] : undefined
  }, [])
}
