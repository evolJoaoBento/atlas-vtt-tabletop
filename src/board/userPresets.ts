/**
 * The user's game system presets, as far as the board reads them: the initiative rules a collection set from one follows
 * until it is edited (Atlas's `collectionInitiativeRules` with `systemPresetsOf`). Atlas keeps each preset as a JSON file in
 * `atlas-vtt/system-presets` or a folder below it (`presetFiles.ts`): the record's `id`, `name` and `rules` at the top. A
 * built-in preset's id (`builtin:`) is never a user's; the first file of an id holds it.
 */
import type { App } from 'obsidian';

export const SYSTEM_PRESET_FOLDER = 'atlas-vtt/system-presets';
const BUILT_IN_ID_PREFIX = 'builtin:';

/** A user preset as the board needs it: its id, and the initiative rules as stored (read by `parseInitiativeRules`). */
export interface UserPresetRules {
  id: string;
  initiative?: unknown;
}

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The preset a file's text holds, or null for one that is not JSON, has no id or name, or a built-in's id. */
export function readUserPreset(text: string): UserPresetRules | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || typeof raw.id !== 'string' || raw.id.trim() === '' || raw.id.startsWith(BUILT_IN_ID_PREFIX)) return null;
  if (typeof raw.name !== 'string' || raw.name.trim() === '') return null;
  return { id: raw.id, ...(isObj(raw.rules) && raw.rules.initiative !== undefined && { initiative: raw.rules.initiative }) };
}

/** Every preset of the files, the first one kept where ids repeat (the files in path order, as Atlas's lower path holds an id). */
export function userPresetsOf(files: ReadonlyArray<{ path: string; text: string }>): UserPresetRules[] {
  const seen = new Set<string>();
  return [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).flatMap(({ text }) => {
    const preset = readUserPreset(text);
    if (!preset || seen.has(preset.id)) return [];
    seen.add(preset.id);
    return [preset];
  });
}

/** The vault's user presets; none where the folder is missing or cannot be read. */
export async function readUserPresets(app: App): Promise<UserPresetRules[]> {
  const adapter = app.vault.adapter;
  const files: Array<{ path: string; text: string }> = [];
  const walk = async (folder: string): Promise<void> => {
    if (!(await adapter.exists(folder))) return;
    const listed = await adapter.list(folder);
    for (const path of listed.files) {
      if (!path.toLowerCase().endsWith('.json')) continue;
      try {
        files.push({ path, text: await adapter.read(path) });
      } catch {
        // One file unreadable just now: the others still count.
      }
    }
    for (const sub of listed.folders) await walk(sub);
  };
  try {
    await walk(SYSTEM_PRESET_FOLDER);
  } catch {
    return [];
  }
  return userPresetsOf(files);
}
