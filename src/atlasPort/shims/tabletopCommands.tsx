// Tabletop's entries in the copied command palette (added by the patch in scripts/atlasPortList.mjs): every toolbar
// button and Tabletop's lighting and board settings (src/palette/tabletopCommands.ts), drawn as Atlas's own entries
// with lucide icons, in the Settings tab; Tabletop Settings, a page like Atlas's, heads that tab (`tabletopSettingsCommands`).
import {
  Blend, BrickWall, CircleDashed, Clapperboard, Cloud, Command, Dices, Ellipsis, Eye, EyeOff, Flashlight, Focus,
  Hammer, Hand, Image as ImageIcon, Lamp, Layers, ListOrdered, MapPin, Moon, Mountain, NotebookText, Paintbrush, PaintRoller, Plug, Radio,
  Redo2, Ruler, Scan, ScanEye, ScrollText, Settings, Shapes, SlidersHorizontal, SquareStack, Sun, Sunset, Swords, TentTree, Undo2, Volume2, Waves,
 Pencil } from 'lucide-react';
import { CoinIcon } from '../app/react/components/CoinIcon';
import { paletteHost } from '../../palette/paletteHost';
import type { TabletopCommand } from '../../palette/tabletopCommands';
import type { ToolbarCommandIcon } from '../../board/toolbarButtons';

const ICONS: Readonly<Record<ToolbarCommandIcon, React.ComponentType>> = {
  sun: Sun, sunset: Sunset, moon: Moon, lamp: Lamp, blur: Focus, shadow: SquareStack, bricks: BrickWall,
  eye: Eye, 'eye-off': EyeOff, layers: Layers, blend: Blend, sight: ScanEye, 'circle-dashed': CircleDashed,
  swords: Swords, hammer: Hammer, clapperboard: Clapperboard, dice: Dices, scroll: ScrollText, notebook: NotebookText,
  'list-ordered': ListOrdered, settings: Settings, undo: Undo2, redo: Redo2, hand: Hand, flashlight: Flashlight,
  sliders: SlidersHorizontal, ruler: Ruler, shapes: Shapes, waves: Waves, mountain: Mountain, 'paint-roller': PaintRoller,
  cloud: Cloud, ground: TentTree, radio: Radio, coin: CoinIcon, image: ImageIcon, command: Command, ellipsis: Ellipsis, plug: Plug, scan: Scan, paintbrush: Paintbrush, volume: Volume2, 'map-pin': MapPin, pencil: Pencil, 'brick-wall': BrickWall,
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function option(command: TabletopCommand, onClose: () => void): any {
  // A switch or a choice keeps its icon (Atlas would swap it for a checkbox): coloured with the accent while on.
  const on = command.active === true;
  const Icon = command.icon === 'eye' && command.active === false ? EyeOff : ICONS[command.icon];
  return {
    id: command.id,
    icon: command.active === undefined
      ? <Icon />
      : <span className={on ? 'atlas-tabletop-command-icon is-on' : 'atlas-tabletop-command-icon'} aria-hidden="true"><Icon /></span>,
    label: command.label,
    keywords: command.keywords,
    section: 'settings',
    ...(command.page
      // A page of the palette, as Atlas's settings entries are: entered like a submenu, opening in place of the list.
      ? { hasSubmenu: true, submenu: [{ id: `${command.id}-all`, icon: null, label: command.label, section: command.id, hasSubmenu: false }] }
      : command.submenu
      ? { hasSubmenu: true, submenu: command.submenu.map((child) => option(child, onClose)) }
      : {
          action: () => {
            onClose();
            command.run?.();
          },
          isToggle: false,
          isActive: on,
        }),
  };
}

/** Tabletop's entries after Atlas's own: its toolbar buttons and lighting presets. */
export function tabletopCommands(onClose: () => void): any[] {
  return (paletteHost()?.tabletopCommands?.() ?? []).filter((command) => !command.page).map((command) => option(command, onClose));
}

/** Tabletop's settings pages, first in the Settings tab with Atlas's gear, above Atlas's own settings pages. */
export function tabletopSettingsCommands(onClose: () => void): any[] {
  return (paletteHost()?.tabletopCommands?.() ?? []).filter((command) => command.page).map((command) => option(command, onClose));
}
