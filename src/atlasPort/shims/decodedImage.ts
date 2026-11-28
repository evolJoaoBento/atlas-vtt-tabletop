// Stand-in for Atlas's pixi/decodedImage.ts @ 0.21.3 (AGPL-3.0) in the copies: Atlas's own, without `decodedSource` (a Pixi texture
// source: Tabletop has no Pixi). The rest decodes and fits an image as Atlas does.
import { withDecodedImage } from '../app/imageProcessing/imageElement';
import { fitWithin } from '../app/imageProcessing/imageLayout';
import { textureCanvas } from '../app/pixi/utils/textureCanvas';

/** An image ready for a texture: a bitmap, or the canvas an `<img>` was drawn on. */
export type DecodedImage = ImageBitmap | HTMLCanvasElement;

const MIME_TYPES: Record<string, string> = {
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'gif': 'image/gif',
  'webp': 'image/webp',
  'svg': 'image/svg+xml',
  'bmp': 'image/bmp',
  'ico': 'image/x-icon',
  'tiff': 'image/tiff',
  'tif': 'image/tiff',
};

/** The MIME type of an image file by its extension. */
export function imageMimeType(extension: string): string {
  return MIME_TYPES[extension.toLowerCase()] || 'image/png';
}

/**
 * Decode an image off the main thread and downscale it to fit `maxSize` a side.
 * Falls back to an <img> + canvas decode for formats createImageBitmap cannot
 * handle (notably SVG in Chromium).
 */
export async function decodeImage(buffer: ArrayBuffer, mimeType: string, maxSize: number): Promise<DecodedImage> {
  const blob = new Blob([buffer], { type: mimeType });
  if (mimeType !== 'image/svg+xml') {
    try {
      const full = await createImageBitmap(blob);
      const target = fitWithin(full, maxSize, maxSize);
      if (target.width === full.width && target.height === full.height) return full;
      const scaled = await createImageBitmap(full, {
        resizeWidth: target.width,
        resizeHeight: target.height,
        resizeQuality: 'high',
      });
      full.close();
      return scaled;
    } catch {
      // Fall through to the <img> path
    }
  }
  return withDecodedImage(blob, (img) => {
    const target = fitWithin({ width: img.naturalWidth || 512, height: img.naturalHeight || 512 }, maxSize, maxSize);
    const drawn = textureCanvas(target.width, target.height);
    if (!drawn) throw new Error('Could not create a drawing surface for the image.');
    drawn.context.drawImage(img, 0, 0, target.width, target.height);
    return drawn.canvas;
  });
}

/** An already decoded image scaled down to fit `maxSize` a side, as `decodeImage` scales; null where it fits already. */
export async function scaledToFit(image: ImageBitmap | HTMLImageElement | HTMLCanvasElement, maxSize: number): Promise<ImageBitmap | null> {
  const size = image instanceof HTMLImageElement ? { width: image.naturalWidth, height: image.naturalHeight } : image;
  const target = fitWithin(size, maxSize, maxSize);
  if (target.width === size.width && target.height === size.height) return null;
  return createImageBitmap(image, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
}
