/**
 * The bar of the drawings selected on the 3D board (`drawSelection.ts`): Atlas's buttons for them (`primaryActions` of
 * Atlas's actions for drawings, the same list its menu is drawn from), and More with the rest, in Atlas's own bar and
 * buttons (`ToolButton`). It stands under the selection on the screen (the board places it); a button that opens
 * choices, and More, open them in the board's Atlas menu at the bar.
 */
import '../atlasPort/installHost';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setIcon, type App } from 'obsidian';
import { Ellipsis } from 'lucide-react';
import { ToolButton } from '../atlasPort/app/packages/components/primitives/ToolButton';
import { TooltipProvider } from '../atlasPort/app/packages/components/primitives/tooltip';
import { AtlasUIContext } from '../atlasPort/shims/atlasUI';
import { choicesOf } from '../atlasPort/app/selection/selectionActions';
import type { MenuEntry } from './atlasMenu';
import { menuOf, type BoardDrawSelection } from './drawSelection';

type Glyph = React.ComponentType<{ className?: string }>;
const glyphs = new Map<string, Glyph>();

/** An Obsidian icon as a button's icon, the same component for the same icon. */
function glyphOf(name: string): Glyph {
  let glyph = glyphs.get(name);
  if (!glyph) {
    glyph = function ActionGlyph(): React.ReactElement {
      const ref = useRef<HTMLSpanElement>(null);
      useEffect(() => {
        if (!ref.current) return;
        ref.current.replaceChildren();
        setIcon(ref.current, name);
      }, []);
      return <span ref={ref} className="atlas-selection-actions__glyph" />;
    };
    glyphs.set(name, glyph);
  }
  return glyph;
}

interface BarProps {
  selection: BoardDrawSelection;
  openMenu: (entries: () => MenuEntry[], at: { x: number; y: number }) => void;
}

function Bar({ selection, openMenu }: BarProps): React.ReactElement | null {
  const [, setVersion] = useState(0);
  useEffect(() => selection.view.subscribe(() => setVersion((v) => v + 1)), [selection]);
  const ref = useRef<HTMLDivElement>(null);
  const primaries = selection.primary();
  if (selection.ids.length === 0 || primaries.length === 0) return null;
  const at = (): { x: number; y: number } => {
    const rect = ref.current?.getBoundingClientRect();
    return rect ? { x: rect.left, y: rect.bottom + 4 } : { x: 0, y: 0 };
  };
  return (
    <div ref={ref} role="toolbar" aria-label="Selection" className="atlas-tool-bar atlas-selection-actions">
      {primaries.map((action) => (
        <ToolButton
          key={action.id}
          icon={glyphOf(action.icon ?? '')}
          label={action.label}
          isActive={false}
          disabled={!action.enabled}
          tooltipSide="bottom"
          {...(action.destructive && { className: 'atlas-selection-actions__destructive' })}
          onClick={() => {
            if (action.kind === 'choices') openMenu(() => menuOf([{ ...action, choices: choicesOf(action) }]).flatMap((entry) => (entry.type === 'submenu' ? entry.children() : [entry])), at());
            else void action.run();
          }}
        />
      ))}
      <ToolButton icon={Ellipsis} label="More" isActive={false} tooltipSide="bottom" onClick={() => openMenu(() => selection.menu(), at())} />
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
    this.root = createRoot(this.el);
    this.root.render(
      <AtlasUIContext.Provider value={{ app, view: null as never, pixiApp: null, renderer: null }}>
        <TooltipProvider delayDuration={300}>
          <Bar selection={selection} openMenu={openMenu} />
        </TooltipProvider>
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
