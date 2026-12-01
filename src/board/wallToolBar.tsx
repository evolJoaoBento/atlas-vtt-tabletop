/**
 * Atlas's Wall tool bars on the 3D board, above the board's toolbar while the tool is in hand, as Atlas's map shows its
 * lighting tool's: the modes (Atlas's `LightingToolBar`, copied piece by piece: its choices, its buttons, its switch), the
 * Snap switch at their end, and after them the bar of the mode's tools (point to point or freehand, the lights to place). Atlas's bar
 * has six modes; the board has Rooms, Walls, Lights, Light zones and Openings (Explored memory is
 * brushed on the lighting's own texture: it is not on the board; the rooms' bucket, which pours over the map's art, is left out
 * as Atlas leaves it out while its experimental switch is off). It reads and writes the tool's view of Atlas's store
 * (`wallTool.ts`). Also mounts Atlas's context menu provider, which Atlas's wall menu opens in, and the popovers of a light and of
 * a light zone (Atlas's own, beside the bulb or the zone's handle).
 */
import '../atlasPort/installHost';
import React from 'react';
import type { App } from 'obsidian';
import { createRoot, type Root } from 'react-dom/client';
import { Magnet } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { t } from '../atlasPort/shims/i18n';
import { ViewStoreProvider, useAtlasStore as useBoardStore } from '../atlasPort/shims/viewStore';
import { AtlasUIContext } from '../atlasPort/shims/atlasUI';
import { ContextMenuProvider } from '../atlasPort/app/react/root/ContextMenuContext';
import { useHotkeyLabels } from '../atlasPort/app/keyboard/useMapHotkeys';
import { MOTION_FAST_MS, easeOut } from '../atlasPort/app/utils/motion';
import { TooltipProvider } from '../atlasPort/app/packages/components/primitives/tooltip';
import { DRAW_MODES, LIGHTING_MODES, ROOM_ACTIONS, ROOM_SHAPES, lightChoices } from '../atlasPort/app/packages/components/toolbar/lightingToolChoices';
import { chosenLightPreset } from '../atlasPort/app/lighting/lightPresetChoice';
import { useMapLightPresets } from '../atlasPort/app/react/hooks/useMapLightPresets';
import { LightPopoverHost } from '../atlasPort/app/pixi/lighting/LightPopover';
import { hasLevels } from '../atlasPort/app/levels/sceneLevels';
import { LevelSurfacePopoverHost } from '../atlasPort/app/pixi/levelSurfaces/LevelSurfacePopover';
import { LightZonePopoverHost } from '../atlasPort/app/pixi/lighting/LightZonePopover';
import { PopoverAnchorContext } from '../atlasPort/shims/lightPopoverPosition';
import { ChoiceButtons, GroupBreak, ToolOptionsBars } from '../atlasPort/app/packages/components/toolbar/ToolOptionsBar';
import { ToolSwitchButton } from '../atlasPort/app/packages/components/toolbar/ToolSwitchButton';
import { RoomMoreMenu } from '../atlasPort/app/packages/components/toolbar/RoomMoreMenu';
import type { BoardWallTool } from './wallTool';

/** The tool's view of Atlas's store (`wallTool.ts`), which has what Atlas's bars read of the map's store. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const useAtlasStore = useBoardStore as <T>(select: (state: any) => T) => T;

/** The modes the board's Wall tool has: Atlas's Rooms, Walls, Lights, Light zones and Openings; Explored memory is not on the board. */
const MODES = LIGHTING_MODES.filter((choice) => choice.value === 'rooms' || choice.value === 'draw' || choice.value === 'place-light' || choice.value === 'light-zone' || choice.value === 'level-surface');

/** Why a mode cannot be chosen now, or null: each needs an Atlas that has it (the tool's view says which modes the Atlas has). */
function useUnavailable(): (mode: string) => string | null {
  const have = useAtlasStore((state) => state.wallModes as Record<string, boolean> | undefined);
  // Openings look down to another level: a scene without levels has none to look down to (Atlas's own reason).
  const levelled = useAtlasStore((state) => hasLevels(state.levels));
  return (mode) => (have && have[mode] === false ? t('fog.needsNewerAtlas') : mode === 'level-surface' && !levelled ? t('openings.needsLevels') : null);
}

/** The Lights mode's tools: the lights of the map's collection, each by the icon of its kind, as Atlas's bar offers them. */
function LightTools({ locked }: { locked: string | null }): React.ReactElement {
  const presets = useMapLightPresets();
  const lightPreset = useAtlasStore((state) => state.lightingTool.lightPreset);
  const setLightingTool = useAtlasStore((state) => state.setLightingTool);
  return <ChoiceButtons key="light" kind="choice" locked={locked} choices={lightChoices(presets)} value={chosenLightPreset(presets, lightPreset).id} onChange={(id) => setLightingTool({ lightPreset: id })} />;
}

/** The Rooms mode's tools: what a stroke does, the shape it has, and the menu (brush size, Stabilization). The door has no shape. */
function RoomTools({ locked }: { locked: string | null }): React.ReactElement {
  const roomTool = useAtlasStore((state) => state.roomTool);
  const setRoomTool = useAtlasStore((state) => state.setRoomTool);
  return (
    <>
      <ChoiceButtons key="action" kind="choice" locked={locked} choices={ROOM_ACTIONS} value={roomTool.action} onChange={(action) => setRoomTool({ action })} />
      <ChoiceButtons key="shape" kind="choice" locked={locked} choices={ROOM_SHAPES.filter((choice) => choice.value !== 'bucket')} value={roomTool.shape}
        onChange={(shape) => setRoomTool({ shape })} unavailable={() => (roomTool.action === 'door' ? t('rooms.doorHint') : null)} />
      <RoomMoreMenu key="more" locked={locked} bucketOn={false} />
    </>
  );
}

/** A room's corners snap to the grid's squares only when asked, which Shift does: in Rooms the button is that switch. */
function SnapSwitch({ mode, locked }: { mode: string; locked: string | null }): React.ReactElement {
  const squares = useAtlasStore((state) => state.grid?.type === 'square' && state.grid.size > 0);
  if (mode !== 'rooms') return <ToolSwitchButton id="lightingSnap" icon={Magnet} label={t('toolbar.snap')} unavailable={locked} />;
  return <ToolSwitchButton id="roomSnap" icon={Magnet} label={t('toolbar.snap')} unavailable={locked ?? (squares ? null : t('toolbar.snapNeedsSquares'))} />;
}

/** Why the bars take no choice now, or null: walls are edited in the GM's view, and the session view shows the players'. */
function useLockedReason(): string | null {
  const isGMView = useAtlasStore((state) => state.isGMView);
  const hotkeyLabel = useHotkeyLabels();
  return isGMView ? null : t('toolbar.lightingNeedsGmView', { key: hotkeyLabel('gmView') });
}

function WallBars(): React.ReactElement {
  const mode = useAtlasStore((state) => state.lightingTool.mode);
  const drawMode = useAtlasStore((state) => state.lightingTool.drawMode);
  const setLightingTool = useAtlasStore((state) => state.setLightingTool);
  const locked = useLockedReason();
  const unavailable = useUnavailable();
  const reduced = useReducedMotion();
  const slide = reduced ? 0 : -6;
  const modeName = MODES.find((choice) => choice.value === mode)?.label ?? '';
  return (
    <TooltipProvider delayDuration={300}>
      <div role="toolbar" aria-label={t('toolbar.lightingModes')} className="atlas-tool-bar atlas-tool-bar--modes">
        <ChoiceButtons kind="mode" locked={locked} choices={MODES} value={mode} unavailable={unavailable} onChange={(value) => setLightingTool({ mode: value })} />
        {/* After the modes, where no change of mode moves it. */}
        <GroupBreak />
        <SnapSwitch mode={mode} locked={locked} />
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {mode !== 'light-zone' && mode !== 'level-surface' && (
        <motion.div
          key={mode}
          role="toolbar"
          aria-label={t('toolbar.modeTools', { mode: modeName })}
          className="atlas-tool-bar atlas-tool-bar--tools"
          initial={{ opacity: 0, x: slide }}
          animate={{ opacity: 1, x: 0, transition: { duration: MOTION_FAST_MS * 1.5 / 1000, ease: easeOut } }}
          exit={{ opacity: 0, transition: { duration: MOTION_FAST_MS / 1000, ease: easeOut } }}
        >
          {mode === 'rooms'
            ? <RoomTools locked={locked} />
            : mode === 'place-light'
              ? <LightTools locked={locked} />
              : <ChoiceButtons key="draw" kind="choice" locked={locked} choices={DRAW_MODES} value={drawMode} onChange={(value) => setLightingTool({ drawMode: value })} />}
        </motion.div>
        )}
      </AnimatePresence>
    </TooltipProvider>
  );
}

function Bars(): React.ReactElement {
  // Shown while the tool is in hand: the view says so as Atlas's store says it of its own (`activeTool`).
  const shown = useAtlasStore((state) => state.activeTool === 'wall' && !state.isPlayerView && !state.isToolbarEditing && !state.isMapLoading);
  return <ToolOptionsBars shown={shown}><WallBars /></ToolOptionsBars>;
}

/** The popovers of a light and of a light zone, over the board: a fixed layer at the window's origin, so each popover's place is in client pixels. */
function Popovers({ tool }: { tool: BoardWallTool }): React.ReactElement {
  return (
    <PopoverAnchorContext.Provider value={tool.anchors}>
      <LightPopoverHost />
      <LightZonePopoverHost />
      <LevelSurfacePopoverHost />
    </PopoverAnchorContext.Provider>
  );
}

export class BoardWallBars {
  private readonly el: HTMLElement;
  private readonly root: Root;
  private readonly popoverEl: HTMLElement;
  private readonly popoverRoot: Root;

  constructor(parent: HTMLElement, app: App, tool: BoardWallTool) {
    this.el = parent.ownerDocument.createElement('div');
    this.el.className = 'atlas-tabletop-wall-bars';
    parent.appendChild(this.el);
    // A press on the bars is theirs, not the board's (no camera drag, no wall under them).
    this.el.addEventListener('pointerdown', (event) => event.stopPropagation());
    this.popoverEl = parent.ownerDocument.createElement('div');
    // Under Atlas's own root class, which its stylesheet scopes every rule to.
    this.popoverEl.className = 'atlas-tabletop-wall-popovers atlas-vtt-plugin atlas-tabletop-atlas';
    Object.assign(this.popoverEl.style, { position: 'fixed', left: '0', top: '0', width: '0', height: '0', zIndex: '60', pointerEvents: 'none' });
    this.popoverEl.addEventListener('pointerdown', (event) => event.stopPropagation());
    parent.ownerDocument.body.appendChild(this.popoverEl);
    this.popoverRoot = createRoot(this.popoverEl);
    this.root = createRoot(this.el);
    this.root.render(
      <AtlasUIContext.Provider value={{ app, view: null as never, pixiApp: null, renderer: null }}>
        <ViewStoreProvider store={tool.view as never}>
          <ContextMenuProvider>
            <Bars />
          </ContextMenuProvider>
        </ViewStoreProvider>
      </AtlasUIContext.Provider>,
    );
    // Atlas's popovers come from `useAtlasUI`'s app and the tool's view of the store, as the bars do; each only stands while the tool's view says one is open.
    this.popoverRoot.render(
      <AtlasUIContext.Provider value={{ app, view: null as never, pixiApp: null, renderer: null }}>
        <ViewStoreProvider store={tool.view as never}>
          <Popovers tool={tool} />
        </ViewStoreProvider>
      </AtlasUIContext.Provider>,
    );
  }

  dispose(): void {
    this.root.unmount();
    this.popoverRoot.unmount();
    this.el.remove();
    this.popoverEl.remove();
  }
}
