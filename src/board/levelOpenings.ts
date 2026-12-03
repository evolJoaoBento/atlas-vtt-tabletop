/**
 * Openings in a level's floor on the 3D board, as Atlas's 2D map shows them (`LevelsBelow`, `levelStack`): where the level shown
 * has an open surface (`levelSurfaces`), its floor is not there, and the level below shows through; Atlas's own stack decides, texel
 * by texel, what shows at each place (the level itself, a level below it sees, or nothing), so the board and Atlas agree on which
 * places are holes and which levels show in them. Pure: the shaders that cut the floor are `openingCut.ts`'s.
 *
 * What the stack leaves out, as Atlas's does: a level shows at most two levels below (`levelsShownBelow`, MAX_LEVELS_SHOWN_BELOW)
 * and only those it `sees`. The transparent parts of a level's map image are openings too, as Atlas's (`artRaster.ts`): a level's
 * picture, where the board holds it, is read once (`LevelPicture`) and laid on the stack's grid (Atlas's `artCells`), so its
 * transparent pixels go through the same stack (its `sees`, its two levels) as a drawn opening does. A level whose picture is not
 * known (not loaded, a video, unreadable) holds floor everywhere, as Atlas's does until it has read the map.
 */
import { levelStack, levelsBelow, levelsShownBelow, showsBelow, stackGrid, type LevelStack, type StackGrid, type StackLevel } from '../atlasPort/app/levels/levelStack';
import { surfacesOnLevel } from '../atlasPort/app/levels/levelSurfaces';
import { artCells, type ArtCells } from '../atlasPort/app/levels/artRaster';
import { NO_STRETCH, type MapStretch } from '../atlasPort/app/grid/mapStretch';
import type { BoardLevel } from './levels';
import { artAlphaOf } from './alphaSample';

/** The cut one floor takes: the texels (of `texel` world pixels) of a box, nonzero where the floor is open. */
export interface OpeningMask {
  /** The box, in world pixels (x right, y down the map, which is the board's z). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Texels across and down the box. */
  columns: number;
  rows: number;
  /** One byte a texel: 255 where the floor is open, 0 where it stands. */
  data: Uint8Array;
}

/** What the openings of the level shown ask of the board. */
export interface OpeningsRead {
  /** The cut of the shown level's floor. */
  mask: OpeningMask;
  /** The levels below drawn through it (those some hole shows), nearest first, and each one's own cut where its floor is open too. */
  below: { id: string; mask: OpeningMask | null }[];
  /** The levels below that nothing shows: drawn by nothing. */
  hidden: string[];
}

/** A level's map picture as the board holds it: what the stack reads its transparent parts from. */
export interface LevelPicture {
  /** The picture itself (read small, once). */
  picture: CanvasImageSource & { width: number; height: number };
  /** The image's own size in pixels (the picture may be a smaller copy of it). */
  size: { width: number; height: number };
  /** How Atlas's alignment lays it on the world; null: as it is. */
  stretch: MapStretch | null;
}

const numbers = new WeakMap<object, number>();
let numbered = 0;

/** A number for a picture, the same each time it is asked: what tells that a level's map was replaced by another picture. */
export function pictureNumber(picture: object): number {
  let number = numbers.get(picture);
  if (number === undefined) { number = ++numbered; numbers.set(picture, number); }
  return number;
}

/** The art of one picture on one grid: kept while the picture lives (the same level read again, by a surface edit, costs none of it). */
const laid = new WeakMap<object, Map<string, ArtCells | null>>();

/** Where level `level`'s own map leaves its floor open on `grid` (Atlas's `artCells`); null where it holds floor all over the world. */
export function artOfLevel(level: BoardLevel, found: LevelPicture | null, grid: StackGrid): ArtCells | null {
  if (!found) return null;
  const alpha = artAlphaOf(found.picture);
  if (!alpha) return null;
  const stretch = found.stretch ?? NO_STRETCH;
  const opens = level.openArt !== false;
  // A whole picture laid level over the world with nothing round it leaves nothing open.
  const covers = (stretch.rotation ?? 0) === 0 && !stretch.offset && found.size.width * stretch.x >= grid.width - 0.5 && found.size.height * stretch.y >= grid.height - 0.5;
  if (covers && !(opens && alpha.clear)) return null;
  const key = `${grid.texel}|${grid.columns}x${grid.rows}|${JSON.stringify(stretch)}|${opens}|${found.size.width}x${found.size.height}`;
  let kept = laid.get(found.picture);
  if (!kept) { kept = new Map(); laid.set(found.picture, kept); }
  if (kept.has(key)) return kept.get(key)!;
  const cells = artCells({ width: found.size.width, height: found.size.height, alpha: { width: alpha.width, height: alpha.height, opaque: alpha.opaque } }, stretch, opens, grid);
  const open = cells.box ? cells : null;
  kept.set(key, open);
  return open;
}

function stackLevel(id: string, levels: readonly BoardLevel[], record: Record<string, unknown> | undefined, art: ArtCells | null): StackLevel {
  return { id, surfaces: surfacesOnLevel(record as never, id, levels as never), ...(art ? { art } : {}) };
}

/** A stack's open texels as a cut: every texel it shows anything but its own level on. Null for a stack with no holes. */
export function maskOfStack(stack: LevelStack): OpeningMask | null {
  const { box, grid } = stack;
  if (!box) return null;
  const data = new Uint8Array(stack.cells.length);
  for (let i = 0; i < data.length; i++) data[i] = stack.cells[i] === 0 ? 0 : 255;
  return { x: box.x * grid.texel, y: box.y * grid.texel, width: box.columns * grid.texel, height: box.rows * grid.texel, columns: box.columns, rows: box.rows, data };
}

/**
 * The openings of level `viewed` over a world `size` (the scene's levels bottom first, `record` the scene's `levelSurfaces`): null
 * where its floor has none (the common case, and a scene without levels), so nothing is cut, drawn or hidden.
 */
export function readOpenings(levels: readonly BoardLevel[], viewed: string | null, record: Record<string, unknown> | undefined, size: { width: number; height: number }, pictures?: (id: string) => LevelPicture | null): OpeningsRead | null {
  if (viewed === null || levels.length < 2 || size.width <= 0 || size.height <= 0) return null;
  const grid = stackGrid(size);
  const artOf = (id: string): ArtCells | null => {
    const level = levels.find((one) => one.id === id);
    return level && pictures ? artOfLevel(level, pictures(id), grid) : null;
  };
  const stackOf = (id: string): LevelStack => levelStack(
    stackLevel(id, levels, record, artOf(id)),
    levelsBelow(levels as never, id).map((level: { id: string }) => stackLevel(level.id, levels, record, artOf(level.id))),
    levelsShownBelow(levels as never, id),
    grid,
  );
  const own = stackOf(viewed);
  const mask = maskOfStack(own);
  if (!mask) return null;
  const below: OpeningsRead['below'] = [];
  const hidden: string[] = [];
  own.levels.forEach((id, index) => {
    if (index === 0) return;
    if (showsBelow(own, index)) below.push({ id, mask: maskOfStack(stackOf(id)) });
  });
  const drawn = new Set(below.map((one) => one.id));
  for (const level of levelsBelow(levels as never, viewed) as { id: string }[]) if (!drawn.has(level.id)) hidden.push(level.id);
  return { mask, below, hidden };
}

/** Whether two cuts are the same holes. */
export function sameMask(a: OpeningMask | null, b: OpeningMask | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.columns === b.columns && a.rows === b.rows && a.width === b.width && a.height === b.height && a.data.length === b.data.length && a.data.every((value, index) => value === b.data[index]);
}

/**
 * The cut players see of a level shown through an opening (`atlasSight.ts`'s `below`): open (255) wherever its ground is not shown to them
 * and wherever the level's own floor is open (`own`, sampled at the cell's centre), standing (0) on the cells that show. The mask reaches a
 * whole map's width beyond the map each way, all of it open, so nothing of the level shows outside the cells the reader answered for.
 */
export function playerMaskOf(cells: { cellSize: number; cols: number; rows: number; shown: Uint8Array }, own: OpeningMask | null): OpeningMask {
  const { cellSize, cols, rows } = cells;
  const columns = cols * 3;
  const data = new Uint8Array(columns * rows * 3).fill(255);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let open = cells.shown[row * cols + col] !== 1;
      if (!open && own) {
        const tx = Math.floor(((col + 0.5) * cellSize - own.x) / own.width * own.columns);
        const ty = Math.floor(((row + 0.5) * cellSize - own.y) / own.height * own.rows);
        if (tx >= 0 && ty >= 0 && tx < own.columns && ty < own.rows && own.data[ty * own.columns + tx]! > 0) open = true;
      }
      data[(row + rows) * columns + col + cols] = open ? 255 : 0;
    }
  }
  return { x: -cols * cellSize, y: -rows * cellSize, width: columns * cellSize, height: rows * 3 * cellSize, columns, rows: rows * 3, data };
}
