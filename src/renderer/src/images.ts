import type { ImageAttachment } from '../../shared/types'

/** Formats the API accepts as-is. Anything else (TIFF, BMP, HEIC…) is re-encoded. */
const PASSTHROUGH = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
/** Longest edge sent to Claude; larger images are scaled down (more adds cost, not detail). */
const MAX_EDGE = 2000
/** Raw bytes above which an image is re-encoded, keeping the base64 well under the API's 5 MB cap. */
const MAX_BYTES = 3_500_000

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('could not read image'))
    reader.readAsDataURL(blob)
  })
}

function fromDataUrl(dataUrl: string): ImageAttachment {
  const comma = dataUrl.indexOf(',')
  const mediaType = dataUrl.slice(5, dataUrl.indexOf(';'))
  return { mediaType, data: dataUrl.slice(comma + 1) }
}

/** Turn a pasted/dropped image file into an attachment Claude can read. */
export async function toImageAttachment(file: Blob): Promise<ImageAttachment> {
  const bitmap = await createImageBitmap(file)
  const longest = Math.max(bitmap.width, bitmap.height)
  const needsResize = longest > MAX_EDGE
  if (PASSTHROUGH.has(file.type) && !needsResize && file.size <= MAX_BYTES) {
    bitmap.close()
    return fromDataUrl(await readAsDataUrl(file))
  }
  const scale = needsResize ? MAX_EDGE / longest : 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  // PNG keeps screenshots crisp; fall back to JPEG only if that is still too big.
  const png = canvas.toDataURL('image/png')
  return fromDataUrl(png.length * 0.75 <= MAX_BYTES ? png : canvas.toDataURL('image/jpeg', 0.9))
}

/** Image files carried by a paste or drop, if any. */
export function imageFilesFrom(transfer: DataTransfer | null): File[] {
  if (!transfer) return []
  const files: File[] = []
  for (const item of Array.from(transfer.items)) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return files
}

export function imageSrc(image: ImageAttachment): string {
  return `data:${image.mediaType};base64,${image.data}`
}
