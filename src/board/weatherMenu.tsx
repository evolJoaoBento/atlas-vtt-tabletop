/**
 * The scene's weather in the board's lighting options bar (the Lighting button's bar above the toolbar): Atlas's own weather section
 * (`SceneWeatherSection`, copied), in the popover the bar gives it. Each step of a slider is written to the scene at once through
 * Atlas's store (`setSceneWeather`, read through the Wall tool's view of it) and shows on the board; as in Atlas it is saved with the
 * map and is never an undo step.
 */
import '../atlasPort/installHost';
import React from 'react';
import type { App } from 'obsidian';
import { createRoot, type Root } from 'react-dom/client';
import { ViewStoreProvider, useAtlasStore as useBoardStore } from '../atlasPort/shims/viewStore';
import { AtlasUIContext } from '../atlasPort/shims/atlasUI';
import { TooltipProvider } from '../atlasPort/app/packages/components/primitives/tooltip';
import { SceneWeatherSection } from '../atlasPort/app/packages/components/toolbar/SceneWeatherSection';
import type { BoardWallTool } from './wallTool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const useAtlasStore = useBoardStore as <T>(select: (state: any) => T) => T;

/** The section, or nothing on an Atlas without scene weather. */
function Weather(): React.ReactElement | null {
  const has = useAtlasStore((state) => typeof state.setSceneWeather === 'function');
  return has ? <SceneWeatherSection /> : null;
}

export class BoardWeatherMenu {
  private readonly root: Root;
  private readonly el: HTMLElement;

  constructor(parent: HTMLElement, app: App, tool: BoardWallTool) {
    this.el = parent.ownerDocument.createElement('div');
    this.el.className = 'atlas-tabletop-weather-menu';
    parent.appendChild(this.el);
    this.root = createRoot(this.el);
    this.root.render(
      <AtlasUIContext.Provider value={{ app, view: null as never, pixiApp: null, renderer: null }}>
        <ViewStoreProvider store={tool.view as never}>
          <TooltipProvider delayDuration={300}>
            <Weather />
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
