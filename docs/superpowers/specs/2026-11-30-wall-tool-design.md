# Wall tool on the 3D board (backlog item 2) — design

Date: 2026-11-30. Asked by the user: "work on the wall tool, should be on edit mode".

## Intent

Atlas's W key opens its lighting tool (walls, rooms, lights, light zones, openings, explored memory). On Tabletop's 3D board
W is the camera, so the tool has been 2D-only (Shift+W did nothing). The GM wants to build walls and rooms right on the
board, in Edit mode, the way Atlas does it on its 2D map. Atlas stays the source of truth: every write is Atlas's own store
action on the map's Atlas store, so Atlas's map, the board, undo and the players all see the same walls.

## User decisions (2026-11-30)

- Scope of this pass: **Walls + Rooms** modes. Lights, light zones, openings and explored memory stay in the backlog.
- Walls and rooms are drawn **on the floor** under the pointer (the ground of the level shown, or a raised top under it),
  snapping as Atlas snaps. A wall being drawn shows as a full-height preview.
- The tool lives in **Edit mode** only (toolbar button in Edit mode; Shift+W from another mode switches to Edit first,
  like the fog tool / board-shortcuts rule).

## Stages

1. **Walls mode** (Atlas `WallEditor`, `WallTool`, `WallDrawingSession`, `WallInteraction`, `DoorPlacement`, `wallEdits`,
   `wallEnds`, `wallJoints`):
   - point to point (click corners; Shift keeps the chain going; double click / Enter / Escape ends; Backspace takes the
     last corner back) and freehand (drag; `simplifyStroke`), both on the floor, wall ends snap to wall ends close by
     (Atlas's `lightingSnap` switch, Alt flips it).
   - one chain / stroke = one undo step (`WallDrawingSession` with Atlas's history transactions).
   - existing walls: click selects (Ctrl adds), drag a wall's end moves it (joined ends move together, `wallJoints`),
     Shift+click on a wall's end continues a chain from it, Shift+click on a wall's line splits it, Delete removes the
     selected walls, Escape clears. Atlas's wall menu (type: wall / door / secret door, one-way, blocks, limited) as far
     as Atlas's own menu module can be copied.
   - the board draws, while the tool is on, Atlas's editing marks over the 3D view: each wall of the level as a line at
     its foot with its end handles (screen overlay, as the draw tool's screen ink), the selected walls highlighted, and
     the chain's rubber line to the pointer.
   - the 3D walls follow the store at once while drawing (a fast path like the drawings' `readMapAnnotations` →
     `annotationsChanged`), not only after the map's full reload.
2. **Rooms mode** (Atlas `RoomEditor`, `wallCarving` (`carvedWalls`/`filledWalls`), `rooms`, `wallSpaces`, `roomDoor`,
   `ShapeStroke`, `RoomPointer`, `roomBucket*`): carve / fill / door; rectangle, points, lasso, brush, bucket (the bucket
   only where Atlas's experimental flag has it on, and only if the map's art can be read; else left out). Alt does the
   opposite of carve/fill. One stroke = one write = one undo step. The overlay shows the shape being drawn on the floor.

## Constraints

- Atlas logic is copied, not rewritten: add the Atlas files to `scripts/atlasPortList.mjs` and run the sync
  (`node scripts/sync-atlas-port.mjs ../atlas-vtt-0.21-ref --newer=../atlas-vtt-0.21-ref`), as earlier tools did. Pixi
  renderers are not copied; the board draws its own marks.
- Bars: Atlas's `LightingToolBar` look (modes bar with Rooms and Walls only + Snap switch; mode tools bar), mounted
  above the board's toolbar like the Draw tool's bars (`drawToolBar.tsx`, `BoardDrawBars`).
- Writes on the board's map's Atlas store through a view (as `drawTool.ts`), so the board's tool, level and view do not
  change Atlas's 2D map's; history via Atlas's `history` module so Tabletop undo (watchAtlasHistory) sees one step.
- Same tool rules as the board's other Edit tools: choosing it puts the others away (`selectTool`, `setDrawTool(false)`
  etc.), Escape puts it away when nothing is under way, a map switch cancels a chain.
- Tests: unit tests for the board-side geometry (floor hit → map point, handle hit tests, snapping) and harness checks
  in `harness/features-test.cjs` (draw a chain, freehand, drag an end, split, delete, undo/redo, carve a rectangle room,
  fill, door). Only impacted tests run (no full suites).

## Left to the builder

Exact overlay styling (follow Atlas's wall colours), handle sizes in screen pixels (Atlas's `wallEndReach` at the zoom
the camera gives at that point), and how the fast wall path is plugged into the board.
