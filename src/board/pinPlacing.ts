/**
 * What the board asks of Atlas's Note Pin tool (P), and what the tool shows on the board. The tool itself is Atlas's
 * (`pinTool.ts`, the GM's board in Obsidian): its picker of icon and note, its cell switch, the pin it places. The board
 * finds where the pointer is on the ground (on a raised shape's top or a solid prop where one is there, as a pin stands
 * on it), draws the preview pin there and places the picker beside it. A pin is a place of the map: its x and y alone
 * are kept, its height is only the ground's under it. Kept apart from `pinTool.ts` so the players' board (also bundled
 * for Connect's web page), which places no pins, does not carry Atlas's tool.
 */

/** The pin the tool would place, as its preview shows it: where, its icon, and the label a numbered or lettered one gets. */
export interface PinPreview {
  x: number;
  y: number;
  icon: string;
  label: string | null;
}

/**
 * The cell a click puts the pin in while the tool's cell switch applies, lit up as Atlas's map lights it (its
 * `HexLinkRenderer`): the outline, in map pixels, inset by its stroke so neighbours do not overlap.
 */
export interface PinCell {
  points: Array<{ x: number; y: number }>;
  stroke: number;
  /**
   * On a hex grid, Atlas's chip over the lit hex (`HexLinkRenderer`): the hex's number and the name of the note linked
   * there; `middle` is the hex's middle and `height` the hex's extent from top to bottom, all in map pixels.
   */
  chip?: { number?: string; title?: string; middle: { x: number; y: number }; height: number };
}

/** The tool's cell switch (Atlas's Snap, or Link to hex on a hex grid), as its menu row shows it. */
export interface PinCellSwitch {
  /** The map's grid is of hexes: the switch links the note to a hex. */
  hex: boolean;
  on: boolean;
  /** The map has no grid to go to a cell of: the row stays, disabled. */
  unavailable: boolean;
}

/** Atlas's Note Pin tool, as the board drives it. */
export interface BoardPinTool {
  /** The tool was taken up or put away (P, the toolbar). */
  setOn(on: boolean): void;
  /** The pointer over the map, in map pixels (null: it left the board): the preview follows it. */
  pointer(at: { x: number; y: number } | null, shift: boolean): void;
  /** A click on the map with the tool on: Atlas's picker asks which note, and the pin is placed there. */
  click(at: { x: number; y: number }, shift: boolean): void;
  /**
   * Opens what the pin links, as Atlas opens it (a note at its heading, a scene, an encounter folder's roll); false where no
   * Atlas view holds the map (the board opens the note itself then).
   */
  open(id: string): boolean;
  /** Moves a pin (a drag let go): one step of Atlas's undo; false where it could not be written (the pin goes back). */
  move(id: string, x: number, y: number): boolean;
  /** Atlas's key for the tool, as the shortcut help writes it; null without one. */
  hotkey(): string | null;
  /** The cell switch as Atlas's map holds it (per view, never saved); null while no Atlas view holds the map. */
  cellSwitch(): PinCellSwitch | null;
  setCellSwitch(on: boolean): void;
}

/** What the tool needs of the board. */
export interface PinToolBoard {
  /** Shows the tool's preview pin standing on the ground there (null: none). */
  showPinPreview(preview: PinPreview | null): void;
  /** Lights up the cell the pin goes to, on the ground under it (null: none). */
  showPinCell(cell: PinCell | null): void;
  /** The map as the board draws it, in map pixels (where Atlas numbers its cells); null while none is shown. */
  mapRect(): { x: number; y: number; width: number; height: number } | null;
  /** Where a pin at this place of the map is on screen (client pixels), standing on its ground; null off screen. */
  pinScreenPoint(x: number, y: number): { x: number; y: number } | null;
}
