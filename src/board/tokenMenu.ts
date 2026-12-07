/**
 * A token's menu on the 3D board, as Atlas's token menu has it (its `InteractionController.showContextMenu`): the
 * Conditions submenu (each condition's badge, ticked when the token has it, − value + for a valued one, staying open
 * while conditions are set), Hide or Show, Add to or Remove from Initiative; then Tabletop's own (the mini, disc or
 * standee); Reset when the token tracks resources; Kill and Delete side by side. Entries only: `atlasMenu.ts` draws
 * them, and `actions` (the board's tab) carry them out.
 */
import type { CollectionRules, ConditionDefinition } from './conditions';
import { CONDITION_ICON_PATHS } from './conditionIconData';
import type { MiniBase } from '../assignments';
import type { MenuEntry } from './atlasMenu';
import type { BoardToken, TokenSettings } from './mapModel';
import { isKillable, resetLabel, visibleResources } from './resources';
import { playersSeeEntry } from './sessionMenus';
import type { BoardResourceShows } from '../connectContract';

export interface TokenMenuActions {
  setCondition(id: string, active: boolean): void;
  stepCondition(id: string, delta: number): void;
  setHidden(hidden: boolean): void;
  setInitiative(join: boolean): void;
  /** Goes into the token's eyes (first person, casting spells there), or out. */
  seeThrough?(on: boolean): void;
  /** Cast, Myself: into the token's eyes, the spell search open (the shapes where there is none). */
  castSelf?(): void;
  /** Steps through the gate the token stands in (a portal spell), out of its twin. */
  goThroughGate?(): void;
  /** Looks at the board from this token's point of view (line of sight), or stops. Absent where the board has none. */
  setPov?(on: boolean): void;
  assignMini(): void;
  removeMini(): void;
  /** The base drawn under the token's mini (a model with no base of its own stands on one). */
  setBase(base: MiniBase): void;
  setStandee(standee: boolean): void;
  /** How high the light the token carries hangs, in grid squares. */
  setLightHeight(height: number): void;
  /** Gives the token to an online player or takes it away (Connect hosting). */
  setController?(playerId: string, controls: boolean): void;
  /** Sets one of the "Players see" choices (Connect hosting): its id, and one of its options' values. */
  setResourceShow?(choiceId: string, value: string): void;
  /** Cast, Player: asks the token's player for a spell (Connect hosting), the spell search open. */
  askSpell?(): void;
  reset(): void;
  kill(): void;
  remove(): void;
}

export interface TokenMenuContext {
  /** The token as it is now (read again whenever the menu redraws); null once it is gone. */
  token(): BoardToken | null;
  /** The name of the gate the token stands in, when it leads somewhere (a portal spell and its twin); else null. */
  gate?(): string | null;
  rules: CollectionRules;
  settings(): TokenSettings;
  inInitiative(): boolean;
  hasMini(): boolean;
  /** The base under the token's mini; none for a token with no mini. */
  miniBase(): MiniBase;
  standee(): boolean;
  /** Whether the board is seen through this token's eyes now. */
  seeing?(): boolean;
  /** Whether the board is being looked at from this token's point of view now. */
  pov?(): boolean;
  /** How high the light the token carries hangs, in squares; null when it carries none. */
  lightHeight(): number | null;
  /** The online session's players and whether each controls the token; null (or absent) while Connect hosts no session. */
  controllers?(): Array<{ playerId: string; name: string; controls: boolean }> | null;
  /** What players see of the token's resources, as Connect offers the choice; null (or absent) without one. */
  resourceShows?(): BoardResourceShows | null;
  /** Whether a spell asked of the token waits for its player. */
  spellAsked?(): boolean;
  actions: TokenMenuActions;
  /** Draws an Obsidian (Lucide) icon into an element. */
  icon(element: HTMLElement, name: string): void;
}

const BADGE_SIZE = 16;
/** The light height steps a quarter square. */
const LIGHT_STEP = 0.25;

/** Whether a colour is light enough that a dark glyph reads better on it (Atlas's `isLightBadgeColor`). */
export function isLightBadgeColor(hex: string): boolean {
  const color = Number.parseInt(hex.replace('#', ''), 16) || 0;
  const channel = (shift: number): number => {
    const value = ((color >> shift) & 0xff) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0) > 0.45;
}

/** A condition's badge as tokens show it in Atlas: its colour, and its icon (or its initial) in white or dark. */
export function conditionBadge(doc: Document, condition: ConditionDefinition, size = BADGE_SIZE): HTMLElement {
  const badge = doc.win.createSpan();
  badge.className = `atlas-condition-badge${isLightBadgeColor(condition.color) ? ' atlas-condition-badge--light' : ''}`;
  badge.setAttribute('aria-hidden', 'true');
  badge.style.setProperty('--atlas-condition-color', condition.color);
  badge.style.width = `${size}px`;
  badge.style.height = `${size}px`;
  badge.style.fontSize = `${size * 0.5}px`;
  const path = condition.icon ? CONDITION_ICON_PATHS[condition.icon] : undefined;
  if (path) {
    const glyphSize = Math.round(size * 0.62);
    const svg = doc.win.createSvg('svg');
    svg.setAttribute('width', String(glyphSize));
    svg.setAttribute('height', String(glyphSize));
    svg.setAttribute('viewBox', '0 0 512 512');
    svg.setAttribute('fill', 'currentColor');
    const glyph = doc.win.createSvg('path');
    glyph.setAttribute('d', path);
    svg.appendChild(glyph);
    badge.appendChild(svg);
  } else {
    badge.textContent = (Array.from(condition.name.trim())[0] ?? '?').toLocaleUpperCase();
  }
  return badge;
}

export function tokenMenuEntries(context: TokenMenuContext): MenuEntry[] {
  const token = context.token();
  if (!token) return [];
  const { actions, rules } = context;
  const entries: MenuEntry[] = [];

  if (rules.conditions.size > 0) {
    entries.push({
      type: 'submenu',
      label: 'Conditions',
      icon: 'palette',
      children: () => {
        const now = context.token();
        if (!now) return [];
        return [...rules.conditions].map(([id, condition]): MenuEntry => {
          const has = now.conditions.includes(id);
          const name = condition.name.trim() || 'Unnamed condition';
          return {
            type: 'item',
            label: name,
            checked: has,
            keepOpen: true,
            leading: (doc) => conditionBadge(doc, condition),
            onClick: () => actions.setCondition(id, !has),
            ...(condition.valued && {
              stepper: {
                value: has ? String(now.conditionValues[id] ?? 1) : '0',
                label: name,
                canDecrement: has,
                onDecrement: () => actions.stepCondition(id, -1),
                onIncrement: () => actions.stepCondition(id, 1),
              },
            }),
          };
        });
      },
    });
  }

  // Connect hosting: which players control a character, as Atlas's own token menu offers it.
  if (token.kind === 'character' && actions.setController && context.controllers?.()) {
    entries.push({
      type: 'submenu',
      label: 'Controlled by',
      icon: 'users',
      children: () => {
        const players = context.controllers?.() ?? [];
        if (players.length === 0) return [{ type: 'item', label: 'No players connected', disabled: true, onClick: () => undefined }];
        return players.map((player): MenuEntry => ({
          type: 'item', label: player.name, checked: player.controls, keepOpen: true,
          onClick: () => actions.setController?.(player.playerId, !player.controls),
        }));
      },
    });
  }

  // Connect hosting: what players see of each resource, as Connect puts it in Atlas's Edit Token dialog.
  const playersSee = actions.setResourceShow && context.resourceShows ? playersSeeEntry(() => context.resourceShows?.() ?? null, (choiceId, value) => actions.setResourceShow?.(choiceId, value)) : null;
  if (playersSee) entries.push(playersSee);

  entries.push({ type: 'item', label: token.hidden ? 'Show' : 'Hide', onClick: () => actions.setHidden(!token.hidden) });
  const joined = context.inInitiative();
  // Cast: through the token's eyes (Myself), or by a player who controls it (Player); in its eyes, the way out.
  const seeing = context.seeing?.() === true;
  const players = (context.controllers?.() ?? []).filter((player) => player.controls);
  if (seeing && actions.seeThrough) {
    entries.push({ type: 'item', label: 'Leave its eyes', onClick: () => actions.seeThrough?.(false) });
  } else if (actions.castSelf && actions.askSpell && players.length > 0) {
    const names = players.map((player) => player.name).join(', ');
    entries.push({
      type: 'submenu', label: 'Cast', icon: 'sparkles',
      children: () => [
        { type: 'item', label: 'Myself', onClick: () => actions.castSelf?.() },
        { type: 'item', label: context.spellAsked?.() ? `Player: ${names} (asked)…` : `Player: ${names}…`, onClick: () => actions.askSpell?.() },
      ],
    });
  } else if (actions.castSelf) {
    entries.push({ type: 'item', label: 'Cast', onClick: () => actions.castSelf?.() });
  } else if (actions.seeThrough) {
    entries.push({ type: 'item', label: 'See through its eyes', onClick: () => actions.seeThrough?.(true) });
  }
  const gate = context.gate?.() ?? null;
  if (gate && actions.goThroughGate) entries.push({ type: 'item', label: `Go through ${gate}`, onClick: () => actions.goThroughGate?.() });
  if (actions.setPov) {
    const on = context.pov?.() === true;
    entries.push({ type: 'item', label: on ? 'Stop POV' : 'Preview POV', onClick: () => actions.setPov?.(!on) });
  }
  entries.push({ type: 'item', label: joined ? 'Remove from Initiative' : 'Add to Initiative', onClick: () => actions.setInitiative(!joined) });

  // Tabletop's own: what the token is drawn as on the 3D board.
  entries.push({ type: 'separator' });
  const hasMini = context.hasMini();
  entries.push({ type: 'item', label: hasMini ? 'Change mini…' : 'Assign mini…', onClick: () => actions.assignMini() });
  if (hasMini) {
    entries.push({ type: 'item', label: 'Remove mini', onClick: () => actions.removeMini() });
    // Picking the base that is set takes it away.
    const base = context.miniBase();
    entries.push({ type: 'item', label: 'Round base', checked: base === 'round', onClick: () => actions.setBase(base === 'round' ? 'none' : 'round') });
    entries.push({ type: 'item', label: 'Square base', checked: base === 'square', onClick: () => actions.setBase(base === 'square' ? 'none' : 'square') });
  }
  const standee = context.standee();
  entries.push({ type: 'item', label: standee ? 'Show as disc' : 'Show as standee', onClick: () => actions.setStandee(!standee) });
  const height = context.lightHeight();
  if (height !== null) {
    entries.push({
      type: 'item', label: 'Light height', keepOpen: true, onClick: () => undefined,
      stepper: { value: `${height} sq`, label: 'Light height', canDecrement: height > 0, onDecrement: () => actions.setLightHeight(height - LIGHT_STEP), onIncrement: () => actions.setLightHeight(height + LIGHT_STEP) },
    });
  }

  const tracked = token.kind === 'character' && visibleResources(token, rules.definitions, context.settings().hiddenResources).length > 0;
  if (tracked) entries.push({ type: 'item', label: resetLabel(rules.definitions), onClick: () => actions.reset() });

  const killable = token.kind === 'character' && isKillable(token, rules.definitions);
  entries.push({
    type: 'custom',
    render: (doc, close) => {
      const row = doc.win.createDiv();
      row.className = 'atlas-ctx-destructive-row';
      const button = (icon: string, label: string, action: () => void): void => {
        const made = doc.win.createDiv();
        made.className = 'atlas-ctx-destructive-btn';
        made.setAttribute('role', 'menuitem');
        made.tabIndex = 0;
        const glyph = doc.win.createSpan();
        glyph.className = 'atlas-ctx-icon';
        context.icon(glyph, icon);
        made.append(glyph, Object.assign(doc.win.createSpan(), { textContent: label }));
        made.addEventListener('click', (event) => { event.stopPropagation(); action(); close(); });
        row.appendChild(made);
      };
      if (killable) button('skull', 'Kill', () => actions.kill());
      button('trash', 'Delete', () => actions.remove());
      return row;
    },
  });
  return entries;
}

