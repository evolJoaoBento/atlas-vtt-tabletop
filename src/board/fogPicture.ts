/**
 * The picture Atlas 0.22's fog look puts over the fog (`fogLook`, set in the fog tool's More menu): read from the vault, kept as one
 * texture, and laid on the map as Atlas lays it (`fogArtRect`): stretched over the map's rectangle, or repeated from its top left
 * corner at the picture's own size times the scale. A picture is read at most as large as Atlas's `FOG_PICTURE_SIDE`, and Atlas
 * lays a tile by that size, so it is laid by it here whatever the device then draws it at. Nothing is made while the look is plain.
 */
import * as THREE from 'three';
import { FOG_PICTURE_SIDE, PLAIN_FOG_LOOK, shownFogLook, type FogLook, type FogPictureFit } from '../atlasPort/app/fog/fogLook';
import { capTexture } from './textureCap';
import { fitTexture, loadImageTexture } from './textures';

/** What the fog volume draws: the picture, where it lies on the map (x, z, width, depth in board units) and whether it repeats. */
export interface FogArt {
  readonly texture: THREE.Texture;
  readonly rect: readonly [number, number, number, number];
  readonly tile: boolean;
}

/** Where one picture lies on the map (Atlas's `fogArtRect`; the map's corner is the board's origin): over the whole map, or one tile of it from its corner. */
export function fogPictureRect(fit: FogPictureFit, map: { readonly width: number; readonly height: number }, picture: { readonly width: number; readonly height: number }): [number, number, number, number] {
  if (fit.mode === 'stretch') return [0, 0, Math.max(map.width, 1), Math.max(map.height, 1)];
  return [0, 0, Math.max(picture.width * fit.scale, 1), Math.max(picture.height * fit.scale, 1)];
}

export interface FogPicturesDeps {
  /** A readable address of a file of the vault; null where there is none. */
  read(path: string): Promise<string | null>;
  /** Whether the vault has the file (a look whose picture is gone is plain fog). */
  exists(path: string): boolean;
  /** The longest side the device draws a texture at. */
  side(): number;
  /** A picture finished reading: the board draws it. */
  changed(): void;
}

export class FogPictures {
  private path: string | null = null;
  private texture: THREE.Texture | null = null;
  /** The picture's size as Atlas lays a tile: read no larger than `FOG_PICTURE_SIDE`. */
  private size = { width: 1, height: 1 };
  /** Counts the pictures asked for, so one read for a look that has gone is let go. */
  private asked = 0;

  constructor(private readonly deps: FogPicturesDeps) {}

  /** What the fog of a map `map` big shows now under `look`: null for plain fog, and while a picture is being read (`changed` says when it is). */
  art(look: FogLook | undefined, map: { readonly width: number; readonly height: number }): FogArt | null {
    const shown = shownFogLook(look ?? PLAIN_FOG_LOOK, (path) => this.deps.exists(path));
    if (shown.kind === 'plain') {
      this.release();
      return null;
    }
    if (shown.path !== this.path) this.begin(shown.path);
    const { texture } = this;
    if (!texture) return null;
    const wrap = shown.fit.mode === 'tile' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    if (texture.wrapS !== wrap) {
      texture.wrapS = wrap;
      texture.wrapT = wrap;
      texture.needsUpdate = true;
    }
    return { texture, rect: fogPictureRect(shown.fit, map, this.size), tile: shown.fit.mode === 'tile' };
  }

  private begin(path: string): void {
    this.release();
    this.path = path;
    const asked = ++this.asked;
    void this.deps.read(path).then((url) => (url ? loadImageTexture(url) : null)).catch(() => null).then((texture) => {
      if (asked !== this.asked) {
        texture?.dispose();
        return;
      }
      if (!texture) return;
      const image = texture.image as { width: number; height: number };
      this.size = fitTexture(image.width, image.height, FOG_PICTURE_SIDE);
      capTexture(texture, Math.min(FOG_PICTURE_SIDE, this.deps.side()));
      // Drawn as the picture's own colours: the fog's shader writes them as they are.
      texture.colorSpace = THREE.NoColorSpace;
      this.texture = texture;
      this.deps.changed();
    });
  }

  private release(): void {
    this.asked++;
    this.path = null;
    this.texture?.dispose();
    this.texture = null;
  }

  /** Whether a picture is kept (for tests). */
  get held(): boolean {
    return this.texture !== null;
  }

  dispose(): void {
    this.release();
  }
}
