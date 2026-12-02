# Tabletop backlog

Ideas and asks not yet planned, one task per item, **in priority order** (top first; set 2026-11-22). Done items leave
this list (their commits say what was done).

Shortcut tasks: each needs the board feature first; then add its id to `ON_BOARD` and an action in
`src/board/boardHotkeys.ts` so the shortcut help lists it. 2D-only tool tasks: on the 3D board their keys (with Shift,
since the camera keeps W/A/S/D/Q/E) do nothing for now; for each, decide what it does on the board (a board stand-in, or
opening Atlas's 2D map with the tool chosen).

1. **Draw tool, the rest** (drawn on the screen and projected onto every surface, walls' tops and doors' leaves too, snap, the eraser
    across surfaces, see-through ink, and selection with the Move tool, its menu and bar are done): Atlas's eraser on its 2D map cuts a
    wall's drawing into pieces whose heights no longer fit, which then lie on the ground on the board; Connect's 2D player page draws a
    wall's drawing as Atlas does, a line along the wall's foot; the selection has no handles to resize or turn a drawing, no Select
    more, and no rubber-band box (Atlas's select tool); while a wall's drawing is dragged down its wall, the preview can sink below the
    ground (the record written on release stops at the floor: `previewInkShift` in `board.ts` does not clamp); Text is item 23.
2. **Wall tool, the rest** (W, Shift+W here; Walls, Rooms, Lights, Light zones and Openings modes are done on `feat/wall-tool`, `feat/wall-rooms`, `feat/wall-lights` and `feat/wall-openings`, 2026-11-30 to 2026-12-02; spec `docs/superpowers/specs/2026-11-30-wall-tool-design.md`): explored memory (Atlas's brush on the lighting's own texture) is not on the board; Openings write Atlas's `levelSurfaces` record (corners by click on the board's level, Enter, a click on the first corner or a double click closes it, one undo step, Escape drops it; the popover turns an opening into floor) and show as 3D marks, but the board does not draw openings themselves yet (a level's floor is not cut to look down to the level below, and no token falls through): that belongs with the board's levels, not with the tool; Rooms' bucket is left out because it pours over the map's art, which the board cannot read, and Atlas has it behind the experimental `roomBucket` switch; Rooms shades the rock outside the rooms as one 3D mesh (nested rooms inside a pillar are shaded twice, and the mesh follows uneven ground at its corners only); limited walls (Atlas's `LIMITED_WALLS` is off in 0.21.3) have their dots coded but not tried on the board; Lights: a light is picked, moved and opened in the Lights and Walls modes only (Atlas does it with any tool); Ctrl on a bulb stays the board's height gesture, so Atlas's Ctrl-click to select more than one light is not offered (one light is selected at a time); Alt does not free a dragged light (it has no snap here); a light's popover is placed beside its bulb on the right or the left, not by Atlas's `placeLightPopover` (which also keeps clear of the ring handles); the rings of the open light are drawn on the floor with Atlas's dashes and handles but without its bloom when the popover opens, nor a hover lift on a handle or Atlas's resize cursors; Light zones: the zones' light does not show on the 3D board's lighting (the board lights from Atlas's scene lighting and placed lights only: a zone's own level and tint are written to Atlas's record and drawn on the zone's handle only); the finger's open-shape strip (Enter, Backspace) and a finger's chain taps; walls drawn on a raised shape's side.
3. **Soundboard** (`S` in Atlas 0.18; left off the board since Shift+S is Silence there).
4. **Sound tool** (S; Atlas 2D-only tool).
5. **Widget keys** (1–5, + / −, and Space / R while a widget is held; 2026-11-20, user).
6. **"Only show toolbar on hover" setting** (Atlas 0.18).
7. **Turn banner, the rest** (Atlas 0.18; the GM's banner over the board is done): the players' banner in Tabletop's player window
    (Atlas's `TurnBannerStage`, viewer `players`: hidden combatants are not announced, names follow the player view's setting), the
    camera following the turn (Atlas's `followTurn`). Connect's player page has no turn banner either. (The "Turn banner" switch is done:
    the board's tracker options menu writes Atlas's own setting.)
8. **Tracker options menu, the rest** (Atlas 0.18; the Compact view, Turn banner, Reset and Clear rows are done, and the board's tracker is
    the compact list when Atlas's setting says so): the menu's party row (add the players at the table, or open the collection's party)
    and Add enemy (a combatant without a token), Clear's confirmation dialog, and Atlas's floating header and number-editing in the
    cards. Atlas 0.18 has no horizontal layout for the GM's tracker (always the right edge; only the players' list can run as a row
    across the top or bottom, mirrored for the far side of the table, in What players see): there is no players' list in Tabletop's
    player window yet to give it.
9. **Explored areas on the board** (Atlas 0.18; "Forget explored areas" is in the lighting menu and writes Atlas's own request, but the board does not draw the players' explored memory at all, so nothing shows the forgetting; the memory lives in Atlas's lighting texture and the saved mask `exploredMask(s)`).
10. **Ranges measure mode** (Atlas 0.18's Ranges: click a token or a place to see its range bands or movement steps; Atlas 0.19 no longer asks for GM view and shows the rings to the players, in the player window and online). The board's measure menu lists Ranges but it is never offered (`rangesUnavailable` has no provider); the rings, the range check between two tokens and the players seeing them are all to build. The key (M) cycles to it where offered.
11. **Order the sides before a fight** (Atlas 0.19: drag a side's heading in the tracker to choose who acts first, written as `initiative.sideOrder`). The board's tracker already lists the sides, and starts the fight (Atlas's `startCombat`), in the order Atlas holds; it has no way to change that order. Atlas's `setSideOrder` is the store action.
12. **Smoother initiative drag** (Atlas 0.19: cards are dragged as a phone's home screen is arranged, with `useRowDrag`; the others shiver and slide aside, and a dropped card glides home). The board's tracker still uses the browser's drag and drop with a drop line.
13. **Initiative list scroll shades** (Atlas 0.19: a fade at the bottom of the list while more lies below, shown without a round at the foot; and the compact list shows at most 12 lines before it scrolls). The board's tracker has the top shade only and its compact list is as tall as its combatants.
14. **Players' ranges, measures and rolls online** (Atlas 0.19 Atlas Online: players see the GM's Ranges rings, roll and edit values written with `adv` / `dis`; Connect's player page and Tabletop's player window have neither).
15. **Stream Deck and Atlas's Sound page** (Atlas 0.19: Stream Deck settings, the music packs, downloads list and sorting on the Sound page): Atlas's own pages, nothing on the board, listed so a later look at the board's sounds (Tabletop's own, `src/sound`) can decide whether to offer any of Atlas's.
16. **Kept measurement popover, the rest** (Atlas 0.19; the handles, the popover with colour, effect, Players see it, Stops at walls, line width, Select tokens and Delete, and the drag/resize/turn are done): the light an area gives (the *Gives light* / *Magical darkness* switch with its two ranges and flicker, and the light an effect chip starts: Atlas's `MeasureLook`, `effectChoice`, `measureLights.ts`); *Follows token* on a circle that lies on a token (an aura, `FollowsToken`) and an aura's far handle that changes how far it reaches (`auraArea.ts`, `AuraDragSetting`); a handle lifts at once under the pointer and while dragged (Atlas eases both); the popover is placed beside its badge on the right or the left, not by Atlas's `placeLightPopover` (which also avoids the ring handles); a handle hidden behind a wall or a tall piece at a low camera is still pressable (the handles are drawn over everything, as the board's pins are); cast spells (3D) have no handle, their own erase stays.
17. **Measure effects and walls, the rest** (Atlas 0.19; areas with an effect stand in 3D from the floor and every area and cast stops at walls: done): the measurement still being dragged (the live overlay) is drawn whole, not cut by walls; Connect's player page and board do not draw an area's effect or its wall cut (the marks Connect sends carry neither `effect` nor `walls`, `TemplateMark.effect` / `uncut`); the spell looks that are meshes (a radiance's rays, a lightning bolt, an ice crystal) are fitted to the footprint's bounding slab and are not cut to its outline, only the body and the particles are; an aura (an area that follows a token) is not drawn with its effect; the light an effect gives stays item 16.
18. **Card menu, the rest** (Atlas 0.21's `initiativeCardMenu`; roll, front/back, edit, side moves, Swap Card With, Sit Out, Delay Turn / Act Now,
    Hide from players and Remove are done): *Place on Map* for a combatant kept beside the map (Atlas's `placeCombatantOnMap`, `placeOffMapToken`),
    the statblock preview (`previewEntry`) and the combatant's conditions submenu (`combatantConditionsMenu`).
19. **Connect: "You" for a token waiting beside the map** (Atlas 0.21.2: a player whose token waits beside the map sees "You" on its card and is
    told when it is their turn again; Atlas sends the token's `beside` alias, `SharedCombatant.beside`). Connect's player page leaves such a
    combatant unclaimed.
20. **Atlas 0.21's Sidekick** (the DM screen on a phone: keys, sound, statblocks with initiative and rolls): Atlas's own, nothing on the board;
    listed so a later look can decide whether the board offers a Sidekick key or its fight list.
21. **Collection screens, the rest** (Atlas 0.21's collection settings, new collection, export and import are on the board, copied):
    the Statblocks tab (Atlas's statblock editor) and sharing a collection to the Armarium open in Atlas; the Armarium pane opens
    Atlas's asset manager on it.
22. **Pin tool, the rest** (Atlas 0.21's Note Pin tool is on the board: its picker, placing on the ground or a raised top, drag,
    open, Atlas's pin menu, P, the lit cell, the Snap / Link to hex switch, the board's level): a dungeon made for a pin (Atlas's
    generator stands in its own map view, and Atlas tells no one which scene it made, so the board's picker says where to make it);
    on a hex grid Atlas's chip over the lit hex (its number and its note's name).
23. **Text tool** (T; Atlas 2D-only tool).
