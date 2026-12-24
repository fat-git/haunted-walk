/**
 * The shareable completion card (FAT-215), drawn in the browser. The canvas
 * itself is the preview; "Save image" downloads the same picture as a PNG.
 */

import { useEffect, useRef, useState } from 'react'
import {
  canvasToFile,
  cardFileName,
  drawCompletionCard,
  type CompletionCardContent,
} from '../lib/completionCard'

interface CompletionCardProps {
  cityId: string
  content: CompletionCardContent
  /** Receives a getter for the card as a File, for the share sheet. */
  onReady?: (getFile: () => Promise<File | null>) => void
}

export function CompletionCard({ cityId, content, onReady }: CompletionCardProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !canvas.getContext) return
    drawCompletionCard(canvas, content)
    try {
      // data: URLs are allowed by the CSP's img-src; blob: URLs are not.
      setImageUrl(canvas.toDataURL('image/png'))
    } catch {
      setImageUrl(null)
    }
    onReady?.(() => canvasToFile(canvas, cardFileName(cityId)))
  }, [cityId, content, onReady])

  const label = `${content.lead} ${content.cityName}. ${content.rank}. ${content.date}.`

  return (
    <figure className="completion-card">
      <canvas
        ref={canvasRef}
        className="completion-card-canvas"
        width={1080}
        height={1080}
        role="img"
        aria-label={label}
      />
      <figcaption className="completion-card-actions">
        {imageUrl && (
          <a
            className="btn btn-secondary"
            href={imageUrl}
            download={cardFileName(cityId)}
          >
            Save image
          </a>
        )}
      </figcaption>
    </figure>
  )
}
