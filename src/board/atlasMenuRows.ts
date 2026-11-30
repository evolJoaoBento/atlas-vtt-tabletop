/**
 * Atlas's menu rows (its `ContextMenuEntry`) and its selection actions (`SelectionAction`), as the board's Atlas menu
 * takes them (`atlasMenu.ts`): items, submenus, separators, and a colour swatch's dot before its row.
 */
import type { SelectionAction } from '../atlasPort/app/selection/selectionActions';
import type { MenuEntry } from './atlasMenu';

/** One of Atlas's menu rows (`ContextMenuEntry`) as the board's. */
export function rowOf(entry: unknown): MenuEntry[] {
  const row = entry as { type?: string; label?: string; icon?: string; onClick?: () => void; checked?: boolean; disabled?: boolean; destructive?: boolean; children?: unknown[] | (() => unknown[]); leading?: { props?: { style?: { backgroundColor?: string } } }; render?: () => { props?: { className?: string } } };
  if (row.type === 'custom') return row.render?.()?.props?.className === 'atlas-ctx-separator' ? [{ type: 'separator' }] : [];
  if (row.type === 'submenu' && row.children) {
    const children = row.children;
    return [{ type: 'submenu', label: row.label ?? '', icon: row.icon ?? '', children: () => (typeof children === 'function' ? children() : children).flatMap(rowOf) }];
  }
  if (!row.label || !row.onClick) return [];
  // A colour swatch's dot (Atlas draws it as the row's leading mark).
  const swatch = row.leading?.props?.style?.backgroundColor;
  return [{
    type: 'item', label: row.label, onClick: row.onClick,
    ...(row.icon && { icon: row.icon }), ...(row.checked !== undefined && { checked: row.checked }), ...(row.disabled && { disabled: true }), ...(row.destructive && { destructive: true }),
    ...(swatch && { leading: (doc: Document) => { const dot = doc.createElement('span'); dot.className = 'atlas-tool-bar__dot'; dot.style.backgroundColor = swatch; return dot; } }),
  }];
}

/** Atlas's selection actions as the board's menu rows. */
export function menuOf(actions: readonly SelectionAction[]): MenuEntry[] {
  return actions.flatMap((action): MenuEntry[] => {
    if (action.kind === 'row') return rowOf(action.row);
    if (action.kind === 'choices') {
      const choices = (action as { choices: unknown[] | (() => unknown[]) }).choices;
      return [{ type: 'submenu', label: action.label, icon: action.icon ?? '', children: () => (typeof choices === 'function' ? choices() : choices).flatMap(rowOf) }];
    }
    return [{
      type: 'item', label: action.label, ...(action.icon && { icon: action.icon }), ...(action.checked !== undefined && { checked: action.checked }),
      ...(!action.enabled && { disabled: true }), ...(action.destructive && { destructive: true }),
      onClick: () => { void action.run(); },
    }];
  });
}
