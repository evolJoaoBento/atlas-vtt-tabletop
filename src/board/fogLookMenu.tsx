/**
 * The fog's look in the fog tool's More menu (Atlas 0.22's `FogLookSection`, copied): Plain or Picture, the picture chosen from the vault
 * by Atlas's own picker, how it lies (Stretch or Tile) and the tile's size. Each choice is written to the scene at once through Atlas's
 * store (`setFogLook`, read through the Wall tool's view of it) and shows on the board; as in Atlas it is saved with the map and is
 * never an undo step.
 */
import '../atlasPort/installHost';
import React from 'react';
import type { App } from 'obsidian';
import { createRoot, type Root } from 'react-dom/client';
import { ViewStoreProvider, useAtlasStore as useBoardStore } from '../atlasPort/shims/viewStore';
import { AtlasUIContext } from '../atlasPort/shims/atlasUI';
import { TooltipProvider } from '../atlasPort/app/packages/components/primitives/tooltip';
import { FogLookSection } from '../atlasPort/app/packages/components/toolbar/FogLookSection';
import type { BoardWallTool } from './wallTool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const useAtlasStore = useBoardStore as <T>(select: (state: any) => T) => T;

/** The section, or nothing on an Atlas without a fog look. */
function Look({ closeMenu }: { closeMenu: () => void }): React.ReactElement | null {
  const has = useAtlasStore((state) => typeof state.setFogLook === 'function' && state.fogLook !== undefined);
  return has ? <FogLookSection closeMenu={closeMenu} /> : null;
}

export class BoardFogLookMenu {
  private readonly root: Root;
  private readonly el: HTMLElement;

  constructor(parent: HTMLElement, app: App, tool: BoardWallTool, closeMenu: () => void) {
    this.el = parent.ownerDocument.createElement('div');
    this.el.className = 'atlas-tabletop-fog-look';
    parent.appendChild(this.el);
    this.root = createRoot(this.el);
    this.root.render(
      <AtlasUIContext.Provider value={{ app, view: null as never, pixiApp: null, renderer: null }}>
        <ViewStoreProvider store={tool.view as never}>
          <TooltipProvider delayDuration={300}>
            <Look closeMenu={closeMenu} />
          </TooltipProvider>
        </ViewStoreProvider>
      </AtlasUIContext.Provider>,
    );
  }

  dispose(): void {
    this.root.unmount();
    this.el.remove();
  }
}
