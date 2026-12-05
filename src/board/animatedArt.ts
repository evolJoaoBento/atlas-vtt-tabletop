/**
 * Moving token art (Atlas 0.22): a video (WebM, MP4, M4V) or an animated GIF, WebP or PNG as a token's picture, shown on
 * the board as Atlas shows it. A video plays muted and looped on a `VideoTexture`; an animated picture is decoded frame
 * by frame with `ImageDecoder` (as Atlas's `AnimatedImage` does: a frame under 20 ms plays at 100 ms, as browsers show
 * GIFs) onto a canvas texture. One texture serves every token of a file (`Shared`, counted: the last to let go frees
 * the file's video or decoder), and at most `max` files play at once, the first loaded (Atlas's `tokenVideosPlaying`).
 * Nothing here runs for a board with no moving art; what plays stops while the board is not seen (`MovingArts.setSeen`).
 */
import * as THREE from 'three';
import { extensionOf, formatOf } from '../atlasPort/app/utils/assetFormats';
import { isAnimatedImageFile } from '../atlasPort/app/imageProcessing/animatedImages';
import { fitTexture } from './textures';

/** What a token's art file holds. */
export type ArtKind = 'still' | 'video' | 'animated-image';

/**
 * What the name of a token's art says of its file: a video by its extension (Atlas's own table, `assetFormats`), a
 * picture that may be animated (GIF, WebP, PNG) or a name that says nothing (an asset id on a Connect player's board,
 * an unknown extension) only by its bytes (`sniff`); any other picture is a still.
 */
export function artGuess(path: string): ArtKind | 'sniff' {
  const format = formatOf(extensionOf(path.split(/[?#]/)[0] ?? ''));
  if (!format) return 'sniff';
  if (format.kind === 'video') return 'video';
  return format.kind === 'animated-image' || format.mime === 'image/png' || format.mime === 'image/webp' ? 'sniff' : 'still';
}

const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));

/** Whether the bytes begin a WebM (Matroska) or an MP4 / M4V / MOV file. */
export function isVideoBytes(head: Uint8Array): boolean {
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true;
  return head.length >= 12 && ascii(head, 4, 4) === 'ftyp';
}

/** The type of a GIF, PNG or WebP by its first bytes; null for any other file. */
export function imageMimeOf(head: Uint8Array): 'image/gif' | 'image/png' | 'image/webp' | null {
  if (ascii(head, 0, 4) === 'GIF8') return 'image/gif';
  if (head[0] === 0x89 && ascii(head, 1, 3) === 'PNG') return 'image/png';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

/** What a file holds, by its bytes: a video, a picture of more than one frame (Atlas's own header reading), or a still. */
export async function kindOfBlob(blob: Blob): Promise<ArtKind> {
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (isVideoBytes(head)) return 'video';
  return (await isAnimatedImageFile(blob)) ? 'animated-image' : 'still';
}

/** Whether this browser decodes pictures frame by frame (WebCodecs' `ImageDecoder`). */
export function decodesAnimatedImages(): boolean {
  return typeof (globalThis as { ImageDecoder?: unknown }).ImageDecoder === 'function';
}

/** What a holder of art has: its texture, and a way to let go (once). */
export interface ArtHold {
  readonly texture: THREE.Texture;
  release(): void;
}

/** Moving art on one texture. */
export interface MovingArt {
  readonly texture: THREE.Texture;
  /** Plays (asks for frames, and tells `onFrame` of each) or holds the frame shown. */
  play(on: boolean): void;
  /** Frees the file: the video's element, the decoder, the texture. */
  dispose(): void;
}

/** Something kept by name and shared, counted: the last holder to let go frees it. */
export class Shared<V> {
  private readonly entries = new Map<string, { count: number; value: Promise<V | null>; done: V | null }>();

  constructor(private readonly open: (key: string) => Promise<V | null>, private readonly close: (value: V) => void, private readonly opened: () => void = () => undefined) {}

  /** The value of `key` (opened once, however many ask), and one more holder of it; null where it cannot be opened (the hold then counts for nothing). */
  acquire(key: string): Promise<V | null> {
    let entry = this.entries.get(key);
    if (!entry) {
      const made: { count: number; value: Promise<V | null>; done: V | null } = { count: 0, value: Promise.resolve(null), done: null };
      made.value = this.open(key).catch(() => null).then((value) => {
        if (this.entries.get(key) === made) {
          made.done = value;
          this.opened();
        } else if (value) {
          // Every holder let go before it was ready.
          this.close(value);
          return null;
        }
        return value;
      });
      this.entries.set(key, made);
      entry = made;
    }
    entry.count += 1;
    return entry.value;
  }

  /** One holder of `key` lets go. */
  release(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count > 0) return;
    this.entries.delete(key);
    if (entry.done) this.close(entry.done);
    // Not ready yet: `acquire` frees it on arrival.
  }

  /** How many holders `key` has. */
  count(key: string): number {
    return this.entries.get(key)?.count ?? 0;
  }

  get size(): number {
    return this.entries.size;
  }

  /** The values that are open, in the order they were first asked for. */
  *values(): IterableIterator<V> {
    for (const entry of this.entries.values()) if (entry.done) yield entry.done;
  }

  /** The values that are open with their keys, in the same order. */
  *pairs(): IterableIterator<[string, V]> {
    for (const [key, entry] of this.entries) if (entry.done) yield [key, entry.done];
  }

  /** Frees everything, whoever holds it. */
  clear(): void {
    const all = [...this.entries.values()];
    this.entries.clear();
    for (const entry of all) {
      if (entry.done) this.close(entry.done);
    }
  }
}

/** Where a holder of art stands in the world now; null where it has no place (taken as in view). */
export type ArtPlace = () => THREE.Vector3 | null;

export interface MovingArtsOptions {
  /** Opens the file of `key` as moving art; null where it is not (a still) or cannot be played. */
  open(key: string): Promise<MovingArt | null>;
  /** How many files play at once. */
  max(): number;
}

/**
 * The board's moving token art: shared by file, counted, and playing only while the board is seen and only for the first
 * `max` files. A board with none holds nothing and asks for nothing.
 */
export class MovingArts {
  private readonly shared: Shared<MovingArt>;
  private seen = true;
  /** Where each holder of a file stands (a token's place in the world); a holder without one is taken as in view. */
  private readonly holders = new Map<string, Set<ArtPlace | undefined>>();
  /** The files none of whose holders is in view: they are held still and give their place to one that is. */
  private off = new Set<string>();
  /** What each open file was last told, so a file is told only when it changes. */
  private readonly told = new WeakMap<MovingArt, boolean>();

  constructor(private readonly options: MovingArtsOptions) {
    this.shared = new Shared(
      (key) => options.open(key),
      (art) => art.dispose(),
      () => this.follow(),
    );
  }

  /** Whether any file is held (the board has moving art). */
  get any(): boolean {
    return this.shared.size > 0;
  }

  /** How many files are held, and how many play. */
  get counts(): { held: number; playing: number; offScreen: number } {
    let held = 0, playing = 0;
    for (const art of this.shared.values()) {
      held += 1;
      if (this.told.get(art) === true) playing += 1;
    }
    return { held, playing, offScreen: this.off.size };
  }

  /** The art of `key` for one more holder; null where it is not moving art. */
  async acquire(key: string, place?: ArtPlace): Promise<ArtHold | null> {
    const art = await this.shared.acquire(key);
    if (!art) {
      this.shared.release(key);
      return null;
    }
    let held = true;
    let set = this.holders.get(key);
    if (!set) this.holders.set(key, (set = new Set()));
    set.add(place);
    this.follow();
    return {
      texture: art.texture,
      release: () => {
        if (!held) return;
        held = false;
        const mine = this.holders.get(key);
        mine?.delete(place);
        if (mine?.size === 0) this.holders.delete(key);
        this.shared.release(key);
        this.follow();
      },
    };
  }

  /**
   * Works out which files no holder shows in view (`inView` is asked of each holder's place) and holds those still, as Atlas pauses
   * a video whose tokens are all off screen. A holder with no place counts as in view. Returns whether the set of files held still changed.
   */
  look(inView: (place: THREE.Vector3) => boolean): boolean {
    const off = new Set<string>();
    for (const [key, set] of this.holders) {
      let visible = false;
      for (const place of set) {
        const at = place?.();
        if (!place || !at || inView(at)) { visible = true; break; }
      }
      if (!visible) off.add(key);
    }
    let same = off.size === this.off.size;
    if (same) for (const key of off) if (!this.off.has(key)) { same = false; break; }
    if (same) return false;
    this.off = off;
    this.follow();
    return true;
  }

  /** The board is on screen (plays) or not (holds the frame shown). */
  setSeen(seen: boolean): void {
    if (seen === this.seen) return;
    this.seen = seen;
    this.follow();
  }

  /** Tells each file whether it plays, where that changed: the first `max` while seen. */
  private follow(): void {
    let places = this.seen ? this.options.max() : 0;
    for (const [key, art] of this.shared.pairs()) {
      const plays = places > 0 && !this.off.has(key);
      if (plays) places -= 1;
      if (this.told.get(art) === plays) continue;
      this.told.set(art, plays);
      art.play(plays);
    }
  }

  dispose(): void {
    this.shared.clear();
  }
}

/** How long a video may take to give its first frame before it is left out. */
const VIDEO_READY_MS = 15000;

/**
 * A video as moving art: muted, looped, inline, from `url`; holds its first frame until it is told to play. `onFrame`
 * is told of each frame the video shows while it plays (`requestVideoFrameCallback`; a timer where a browser lacks it).
 */
export function openVideoArt(url: string, onFrame: () => void): Promise<MovingArt | null> {
  return new Promise((resolve) => {
    const video = createEl('video');
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    const win = video.ownerDocument.defaultView ?? window;
    const free = (): void => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
    const timer = win.setTimeout(() => { free(); resolve(null); }, VIDEO_READY_MS);
    video.addEventListener('error', () => { win.clearTimeout(timer); free(); resolve(null); }, { once: true });
    video.addEventListener('loadeddata', () => {
      win.clearTimeout(timer);
      if (!(video.videoWidth > 0)) { free(); resolve(null); return; }
      // The element's own size is what the standee's shape is taken from.
      video.width = video.videoWidth;
      video.height = video.videoHeight;
      const texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      texture.userData.moving = 'video';
      texture.needsUpdate = true;
      const frames = 'requestVideoFrameCallback' in video;
      let playing = false;
      let handle = 0;
      const ask = (): void => {
        handle = frames
          ? video.requestVideoFrameCallback(() => { handle = 0; if (!playing) return; onFrame(); ask(); })
          : win.setTimeout(() => { handle = 0; if (!playing) return; onFrame(); ask(); }, 33);
      };
      const stop = (): void => {
        if (handle === 0) return;
        if (frames) video.cancelVideoFrameCallback(handle); else win.clearTimeout(handle);
        handle = 0;
      };
      resolve({
        texture,
        play: (on) => {
          if (on === playing) return;
          playing = on;
          if (on) { void video.play().catch(() => undefined); ask(); } else { video.pause(); stop(); }
        },
        dispose: () => {
          playing = false;
          stop();
          // The texture's own `dispose` stops its frame callback; the element lets go of its file.
          texture.dispose();
          free();
        },
      });
    }, { once: true });
    video.src = url;
  });
}

/** What the decoder gives (WebCodecs), as far as this reads it. */
interface Frame { displayWidth: number; displayHeight: number; duration: number | null; close(): void }
interface Decoder {
  tracks: { ready: Promise<void>; selectedTrack: { animated: boolean; frameCount: number } | null };
  decode(options: { frameIndex: number }): Promise<{ image: Frame }>;
  close(): void;
}
interface DecoderClass { new (init: { data: ArrayBuffer; type: string }): Decoder; isTypeSupported(type: string): Promise<boolean> }

/** A frame under 20 ms plays at 100 ms, as browsers show GIFs. */
export function frameDelay(durationMicroseconds: number | null | undefined): number {
  const ms = (durationMicroseconds ?? 0) / 1000;
  return ms >= 20 ? ms : 100;
}

/**
 * An animated GIF, WebP or PNG as moving art: its frames are decoded when they are due (one at a time, never all of
 * them) onto a canvas of at most `maxSide` on a side, which keeps its transparency. Null where the browser has no
 * `ImageDecoder` or the file has one frame.
 */
export async function openImageArt(blob: Blob, maxSide: number, onFrame: () => void): Promise<MovingArt | null> {
  const Decoding = (globalThis as { ImageDecoder?: DecoderClass }).ImageDecoder;
  if (!Decoding) return null;
  const mime = imageMimeOf(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
  if (!mime || !(await Decoding.isTypeSupported(mime))) return null;
  const decoder = new Decoding({ data: await blob.arrayBuffer(), type: mime });
  let closed = false;
  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track?.animated || track.frameCount < 2) { decoder.close(); return null; }
    const count = track.frameCount;
    const { image } = await decoder.decode({ frameIndex: 0 });
    const size = fitTexture(image.displayWidth, image.displayHeight, maxSide);
    const canvas = createEl('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) { image.close(); decoder.close(); return null; }
    const draw = (frame: Frame): void => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(frame as unknown as CanvasImageSource, 0, 0, canvas.width, canvas.height);
      frame.close();
    };
    draw(image);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.userData.moving = 'image';
    texture.userData.sourceSize = { width: image.displayWidth, height: image.displayHeight };
    const win = canvas.ownerDocument.defaultView ?? window;
    let playing = false;
    let decoding = false;
    let timer = 0;
    let next = 1;
    const step = (): void => {
      timer = 0;
      if (!playing || closed || decoding) return;
      decoding = true;
      const started = performance.now();
      const index = next;
      decoder.decode({ frameIndex: index }).then(({ image: frame }) => {
        decoding = false;
        // Stopped, or let go, while it was decoded: the frame is dropped and shown when it plays again.
        if (!playing || closed) { frame.close(); return; }
        const delay = frameDelay(frame.duration);
        draw(frame);
        next = (index + 1) % count;
        texture.needsUpdate = true;
        onFrame();
        timer = win.setTimeout(step, Math.max(0, delay - (performance.now() - started)));
      }, (error: unknown) => {
        decoding = false;
        if (closed) return;
        console.warn('Tabletop: a frame of the token art could not be decoded:', error);
        playing = false;
      });
    };
    return {
      texture,
      play: (on) => {
        if (on === playing) return;
        playing = on;
        if (on) { if (timer === 0 && !decoding) timer = win.setTimeout(step, 0); }
        else if (timer !== 0) { win.clearTimeout(timer); timer = 0; }
      },
      dispose: () => {
        closed = true;
        playing = false;
        if (timer !== 0) win.clearTimeout(timer);
        timer = 0;
        decoder.close();
        texture.dispose();
      },
    };
  } catch (error) {
    if (!closed) decoder.close();
    throw error;
  }
}
