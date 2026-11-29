/**
 * Atlas's Draw tool bars on the 3D board: Atlas 0.21's own `DrawToolBar` (copied, src/atlasPort/app), above the board's
 * toolbar while the tool is in hand, as Atlas's map shows them above its own: the modes, the menu of how points land
 * (Snap, Constrain), and the mode's tools (colour, size, players, layer, and what the mode has of its own). It reads and
 * writes the tool's view of Atlas's store (`drawTool.ts`), so a colour picked here is the one Atlas's map draws with next.
 */
import '../atlasPort/installHost';
import type { App } from 'obsidian';
import { createRoot, type Root } from 'react-dom/client';
import { DrawToolBar } from '../atlasPort/app/packages/components/toolbar/DrawToolBar';
import { ViewStoreProvider } from '../atlasPort/shims/viewStore';
import { AtlasUIContext } from '../atlasPort/shims/atlasUI';
import type { BoardDrawTool } from './drawTool';

export class BoardDrawBars {
  private readonly el: HTMLElement;
  private readonly root: Root;

  constructor(parent: HTMLElement, app: App, tool: BoardDrawTool) {
    this.el = parent.ownerDocument.createElement('div');
    this.el.className = 'atlas-tabletop-draw-bars';
    parent.appendChild(this.el);
    // A press on the bars is theirs, not the board's (no camera drag, no drawing under them).
    this.el.addEventListener('pointerdown', (event) => event.stopPropagation());
    this.root = createRoot(this.el);
    this.root.render(
      <AtlasUIContext.Provider value={{ app, view: null as never, pixiApp: null, renderer: null }}>
        <ViewStoreProvider store={tool.view as never}>
          <DrawToolBar />
        </ViewStoreProvider>
      </AtlasUIContext.Provider>,
    );
  }

  dispose(): void {
    this.root.unmount();
    this.el.remove();
  }
}
