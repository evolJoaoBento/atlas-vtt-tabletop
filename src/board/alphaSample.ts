/**
 * Whether a picture is solid at a point (its alpha there at least half): the floors' see-through parts, which a carried
 * token falls through to the layer below. Each picture is read once, small (at most 256 pixels a side), and kept while
 * the picture lives.
 */
type Picture = CanvasImageSource & { width: number; height: number };

const SIDE = 256;
const read = new WeakMap<object, { alpha: Uint8ClampedArray; width: number; height: number } | null>();

/** Whether `picture` is solid at (u, v) (0..1 across and down); null when it cannot be read (a tainted picture). */
export function opaqueAt(picture: Picture, u: number, v: number): boolean | null {
  let sampled = read.get(picture);
  if (sampled === undefined) {
    sampled = sample(picture);
    read.set(picture, sampled);
  }
  if (!sampled) return null;
  if (u < 0 || v < 0 || u > 1 || v > 1) return false;
  const x = Math.min(sampled.width - 1, Math.floor(u * sampled.width));
  const y = Math.min(sampled.height - 1, Math.floor(v * sampled.height));
  return sampled.alpha[y * sampled.width + x]! >= 128;
}

function sample(picture: Picture): { alpha: Uint8ClampedArray; width: number; height: number } | null {
  if (!(picture.width > 0) || !(picture.height > 0) || typeof document === 'undefined') return null;
  const scale = Math.min(1, SIDE / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(picture, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3]!;
    return { alpha, width, height };
  } catch {
    return null;
  }
}

// ── What a level's own map leaves open (Atlas's `artRaster.ts`) ────────────────────────────────────────────────

/** A level's pixels at most this opaque (of 255) are transparent: Atlas's `OPEN_ALPHA_BYTE`. */
const OPEN_ALPHA = 8;
/** The longest side of the overview the art is read at: a picture smaller than that is read whole. */
const ART_SIDE = 1024;
const arts = new WeakMap<object, { width: number; height: number; opaque: Uint8Array; clear: boolean } | null>();

/**
 * Which pixels of `picture` hold art (alpha above Atlas's `OPEN_ALPHA_BYTE`), one byte each on an overview of at most 1,024 pixels a
 * side, as Atlas's `ArtAlpha` is read from its overview; `clear` says whether any pixel is transparent at all (a whole map is the
 * common case, and then its floor is open nowhere inside it). Null where the picture cannot be read (a video, a tainted picture):
 * it holds floor everywhere, as Atlas fails closed. Read once per picture, kept while the picture lives.
 */
export function artAlphaOf(picture: Picture): { width: number; height: number; opaque: Uint8Array; clear: boolean } | null {
  const kept = arts.get(picture);
  if (kept !== undefined) return kept;
  const read = readArt(picture);
  arts.set(picture, read);
  return read;
}

function readArt(picture: Picture): { width: number; height: number; opaque: Uint8Array; clear: boolean } | null {
  const natural = picture as unknown as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number };
  if (typeof natural.videoWidth === 'number') return null;
  const [sourceWidth, sourceHeight] = [natural.naturalWidth || picture.width, natural.naturalHeight || picture.height];
  if (!(sourceWidth > 0) || !(sourceHeight > 0) || typeof document === 'undefined') return null;
  const scale = Math.min(1, ART_SIDE / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(picture, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const opaque = new Uint8Array(width * height);
    let clear = false;
    for (let i = 0; i < opaque.length; i++) {
      if (data[i * 4 + 3]! > OPEN_ALPHA) opaque[i] = 1; else clear = true;
    }
    return { width, height, opaque, clear };
  } catch {
    return null;
  }
}
