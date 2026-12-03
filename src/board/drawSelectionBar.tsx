/**
 * The bar of the drawings selected on the 3D board (`drawSelection.ts`): Atlas's own bar under a selection (its tools,
 * `DrawModeTool`, over a view of Atlas's store whose selection is the board's), and More with the rest of Atlas's menu of
 * drawings in the board's Atlas menu. It stands under the selection on the screen (the board places it).
 */
import '../atlasPort/installHost';
import React, { useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { App } from 'obsidian';
import { Ellipsis, Plus, Proportions } from 'lucide-react';
import { ToolButton } from '../atlasPort/app/packages/components/primitives/ToolButton';
import { TooltipProvider } from '../atlasPort/app/packages/components/primitives/tooltip';
import { AtlasUIContext } from '../atlasPort/shims/atlasUI';
import { toolSwitch } from '../atlasPort/app/types/toolSwitches';
import { useAtlasStore, ViewStoreProvider } from '../atlasPort/shims/viewStore';
import { t } from '../atlasPort/shims/i18n';
import { DrawModeTool } from '../atlasPort/app/packages/components/toolbar/DrawModeTools';
import { selectionBarTools } from '../atlasPort/app/packages/components/toolbar/selectionBarTools';
import { GroupBreak } from '../atlasPort/app/packages/components/toolbar/ToolOptionsBar';
import { BarSideProvider } from '../atlasPort/app/packages/components/toolbar/barSide';
import { useDrawStyle } from '../atlasPort/app/packages/components/toolbar/useDrawStyle';
import type { MenuEntry } from './atlasMenu';
import type { BoardDrawSelection } from './drawSelection';

interface BarProps {
  selection: BoardDrawSelection;
  openMenu: (entries: () => MenuEntry[], at: { x: number; y: number }) => void;
}

/**
 * Atlas's bar under a selection (its `SelectionBar`): the tools every selected drawing has (colour, size, a line's dash
 * and arrowheads, a shape's fill, see-through ink), their order, who sees them, where they lie, their lock and Delete,
 * each Atlas's own (`DrawModeTool`, changing what is selected alone); then More, with the rest of Atlas's menu of them. Select more
 * (Atlas's switch) leads the bar.
 */
function Bar({ selection, openMenu }: BarProps): React.ReactElement | null {
  const access = useDrawStyle();
  const ref = useRef<HTMLDivElement>(null);
  const tools = selectionBarTools(access.selected as never);
  // Atlas's Select more: a press adds a drawing or takes it out, and a box adds what it touches.
  const more = useAtlasStore((state) => (state as { selectMore?: boolean }).selectMore === true);
  // Atlas's Constrain switch (`drawConstrain`, which its Draw tool's placing menu holds): resizing and turning keep proportions and steps.
  const constrain = useAtlasStore((state) => toolSwitch(state as never, 'drawConstrain'));
  if (selection.ids.length === 0 || tools.length === 0) return null;
  const at = (): { x: number; y: number } => {
    const rect = ref.current?.getBoundingClientRect();
    return rect ? { x: rect.right, y: rect.bottom + 4 } : { x: 0, y: 0 };
  };
  return (
    <div ref={ref} role="toolbar" aria-label={t('draw.selectionBar')} className="atlas-tool-bar atlas-selection-bar">
      <BarSideProvider value="bottom">
        <ToolButton icon={Plus} label={t('selection.selectMore')} isActive={more} pressed={more} tooltipSide="bottom" onClick={() => selection.setSelectMore(!more)} />
        {selection.reshapable && (
          <ToolButton icon={Proportions} label={t('toolbar.constrain')} isActive={constrain} pressed={constrain} tooltipSide="bottom" onClick={() => selection.view.getState().setToolSwitch?.('drawConstrain', !constrain)} />
        )}
        <GroupBreak />
        {tools.map((group, index) => (
          <React.Fragment key={group.join(' ')}>
            {index > 0 && <GroupBreak />}
            {group.map((id) => <DrawModeTool key={id} id={id} access={access} locked={null} selectionOnly />)}
          </React.Fragment>
        ))}
        <GroupBreak />
        <ToolButton icon={Ellipsis} label={t('selection.more')} isActive={false} tooltipSide="bottom" onClick={() => openMenu(() => selection.menu(), at())} />
      </BarSideProvider>
    </div>
  );
}

export class BoardDrawSelectionBar {
  readonly el: HTMLElement;
  private readonly root: Root;

  constructor(parent: HTMLElement, app: App, selection: BoardDrawSelection, openMenu: BarProps['openMenu']) {
    this.el = parent.ownerDocument.createElement('div');
    this.el.className = 'atlas-tabletop-draw-selection atlas-tabletop-atlas atlas-vtt-plugin';
    // Over the board's frame, at its top left: `place` stands it under the selection.
    Object.assign(this.el.style, { position: 'absolute', left: '0', top: '0', zIndex: '30', display: 'none' });
    parent.appendChild(this.el);
    // A press on the bar is its own, not the board's.
    this.el.addEventListener('pointerdown', (event) => event.stopPropagation());
    // The pointer on the bar is over no drawing: the outline of the one it just left goes.
    this.el.addEventListener('pointerenter', () => selection.hoverInk(null));
    this.root = createRoot(this.el);
    this.root.render(
      <AtlasUIContext.Provider value={{ app, view: null as never, pixiApp: null, renderer: null }}>
        <ViewStoreProvider store={selection.view as never}>
          <TooltipProvider delayDuration={300}>
            <Bar selection={selection} openMenu={openMenu} />
          </TooltipProvider>
        </ViewStoreProvider>
      </AtlasUIContext.Provider>,
    );
  }

  /** Stands the bar centred under the screen box of the selection (client pixels); hidden without one. */
  place(box: { left: number; right: number; bottom: number } | null, within: DOMRect): void {
    if (!box) { this.el.style.display = 'none'; return; }
    this.el.style.display = '';
    const width = this.el.offsetWidth || 200;
    const x = Math.min(within.right - width - 8, Math.max(within.left + 8, (box.left + box.right) / 2 - width / 2));
    const y = Math.min(within.bottom - 60, box.bottom + 12);
    this.el.style.transform = `translate(${Math.round(x - within.left)}px, ${Math.round(y - within.top)}px)`;
  }

  dispose(): void {
    this.root.unmount();
    this.el.remove();
  }
}
