import type { ParityRow } from './types';

/** Atlas 0.15.0's toolbar catalog (as 0.12.0's) (`toolbarCatalog.ts`), in Atlas's order, then its undo unit (Atlas 0.17 took the undo unit off its toolbar). */
export const ATLAS_TOOLBAR: readonly ParityRow[] = [
  { id: 'move', status: 'mapped', note: "The board's Move/Select tool (with the laser pointer), in Play mode; in Edit mode moving and selecting is what the board does with no tool in hand, and there is no laser." },
  { id: 'fog', status: 'native', note: "The board's Fog Tool (Edit mode, Atlas's key): Atlas 0.18's bars and fog actions on Atlas's own fog. Brush first; the other shapes follow." },
  { id: 'draw', status: 'mapped', note: "The board's Draw tool (B), in Edit mode only (B in Play mode goes to Edit mode)." },
  { id: 'text', status: 'not-yet', note: 'Text is a later round. Atlas 0.16 took the tool off its toolbar.', droppedIn: '0.16.0' },
  { id: 'measure', status: 'native', note: "The board's Measure tool (line, circle, cone, in the theme's accent), and the token drag ruler." },
  { id: 'wall', status: 'mapped', note: "The board's Wall tool (Edit mode, Shift+W): Atlas 0.21's six modes on the floor: Rooms, Walls (point to point and freehand, wall ends, doors, Atlas's wall menu), Lights, Light zones, Openings and Explored memory (Reveal and Forget with the brush, lasso and rectangle); the board also has its lighting menu." },
  { id: 'pin', status: 'not-yet', note: 'Placing note pins is a later round; the board shows them.' },
  { id: 'audio', status: 'not-yet', note: 'Ambient sound (off in Atlas 0.12.0) is a later round.' },
  { id: 'dice', status: 'native', note: "The board's own dice (Tabletop dice) and dice log." },
  { id: 'loot', status: 'native', note: 'Random tables window on the board (src/loot).' },
  { id: 'assets', status: 'native', note: 'Asset manager on the board, spawning onto the board (src/assets).' },
  { id: 'palette', status: 'native', note: 'Command palette on the board (src/palette).' },
  { id: 'undo', status: 'native', note: "The board's Undo/Redo (Atlas's keys): Atlas's own history for map changes Atlas takes, the file's text otherwise, and Tabletop's own data (water, props, walls, minis, layers) and templates.", droppedIn: '0.17.0' },
];
