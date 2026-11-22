/**
 * Reading a photo for tracing, and the view onto it. The photo is decoded in
 * the browser and held in memory; nothing is uploaded.
 */

import type { Point } from '../geometry/solve'
import type { PhotoMeta } from './traceSchema'

export interface LoadedPhoto {
  meta: PhotoMeta
  /** Decoded pixels, ready to draw. */
  image: ImageBitmap
}

/** Decodes a photo file and identifies it by name, pixel size and SHA-256. */
export async function readPhoto(file: File): Promise<LoadedPhoto> {
  const [bytes, image] = await Promise.all([file.arrayBuffer(), createImageBitmap(file)])
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return {
    meta: { url: null, filename: file.name, width: image.width, height: image.height, sha256 },
    image,
  }
}

/** Photo pixels to screen (CSS px): `screen = photo · scale + offset`. */
export interface PhotoView {
  scale: number
  offset: Point
}

export const UNIT_VIEW: PhotoView = { scale: 1, offset: { x: 0, y: 0 } }

export function toScreen(view: PhotoView, p: Point): Point {
  return { x: p.x * view.scale + view.offset.x, y: p.y * view.scale + view.offset.y }
}

export function toPhoto(view: PhotoView, p: Point): Point {
  return { x: (p.x - view.offset.x) / view.scale, y: (p.y - view.offset.y) / view.scale }
}

/** The whole photo, centred in the canvas with `padding` CSS px around it. */
export function fitPhoto(
  photo: { width: number; height: number },
  canvas: { width: number; height: number },
  padding = 16,
): PhotoView {
  const scale = Math.min(
    (canvas.width - 2 * padding) / photo.width,
    (canvas.height - 2 * padding) / photo.height,
  )
  if (!(scale > 0)) return UNIT_VIEW
  return {
    scale,
    offset: {
      x: (canvas.width - photo.width * scale) / 2,
      y: (canvas.height - photo.height * scale) / 2,
    },
  }
}

/** Zooms by `factor`, keeping the photo pixel under the screen point `at` where it is. */
export function zoomAt(view: PhotoView, factor: number, at: Point): PhotoView {
  const scale = Math.min(Math.max(view.scale * factor, 0.01), 100)
  const k = scale / view.scale
  return {
    scale,
    offset: { x: at.x - (at.x - view.offset.x) * k, y: at.y - (at.y - view.offset.y) * k },
  }
}

export function panBy(view: PhotoView, delta: Point): PhotoView {
  return { ...view, offset: { x: view.offset.x + delta.x, y: view.offset.y + delta.y } }
}
