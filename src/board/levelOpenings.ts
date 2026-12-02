/**
 * Openings in a level's floor on the 3D board, as Atlas's 2D map shows them (`LevelsBelow`, `levelStack`): where the level shown
 * has an open surface (`levelSurfaces`), its floor is not there, and the level below shows through; Atlas's own stack decides, texel
 * by texel, what shows at each place (the level itself, a level below it sees, or nothing), so the board and Atlas agree on which
 * places are holes and which levels show in them. Pure: the shaders that cut the floor are `openingCut.ts`'s.
 *
 * What the stack leaves out, as Atlas's does: a level shows at most two levels below (`levelsShownBelow`, MAX_LEVELS_SHOWN_BELOW)
 * and only those it `sees`; the transparent parts of a level's map image are not read here (the board's floors already drop
 * them: the picture's cut-out), so a hole in the image shows the level below through the layer machinery, not through the stack.
 */
import { levelStack, levelsBelow, levelsShownBelow, showsBelow, stackGrid, type LevelStack, type StackLevel } from '../atlasPort/app/levels/levelStack';
import { surfacesOnLevel } from '../atlasPort/app/levels/levelSurfaces';
import type { BoardLevel } from './levels';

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

function stackLevel(id: string, levels: readonly BoardLevel[], record: Record<string, unknown> | undefined): StackLevel {
  return { id, surfaces: surfacesOnLevel(record as never, id, levels as never) };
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
export function readOpenings(levels: readonly BoardLevel[], viewed: string | null, record: Record<string, unknown> | undefined, size: { width: number; height: number }): OpeningsRead | null {
  if (viewed === null || levels.length < 2 || !record || size.width <= 0 || size.height <= 0) return null;
  const grid = stackGrid(size);
  const stackOf = (id: string): LevelStack => levelStack(
    stackLevel(id, levels, record),
    levelsBelow(levels as never, id).map((level: { id: string }) => stackLevel(level.id, levels, record)),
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
