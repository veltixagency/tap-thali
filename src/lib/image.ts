/**
 * Shrinks a photo in the browser before upload: max 800px side, WebP, under 300 KB.
 * Small images load fast on cheap phones and stay inside the free storage plan.
 */
export const MAX_IMAGE_BYTES = 300 * 1024;
export const MAX_SIDE = 800;
export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function fitWithin(
  width: number,
  height: number,
  max = MAX_SIDE,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Qualities tried in order until the file is small enough. */
export const QUALITY_STEPS = [0.82, 0.72, 0.6, 0.5, 0.4];

export async function compressImage(file: File): Promise<Blob> {
  if (!ACCEPTED_TYPES.includes(file.type)) throw new Error('PHOTO_TYPE');
  const bitmap = await createImageBitmap(file);
  let { width, height } = fitWithin(bitmap.width, bitmap.height);
  for (let shrink = 0; shrink < 3; shrink++) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('PHOTO_TOO_BIG');
    ctx.drawImage(bitmap, 0, 0, width, height);
    for (const q of QUALITY_STEPS) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', q),
      );
      if (blob && blob.size <= MAX_IMAGE_BYTES && blob.type === 'image/webp') return blob;
    }
    width = Math.round(width * 0.75);
    height = Math.round(height * 0.75);
  }
  throw new Error('PHOTO_TOO_BIG');
}
