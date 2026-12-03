// Atlas source: src/app/react/hooks/useDetectGridOnNewScenes.ts @ 0.22.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import { useEffect, useState } from 'react';
import type { App } from 'obsidian';
import { SettingsService } from '../../../shims/settingsService';

/** Whether new scenes look for the grid of their map, kept current as the setting changes, and its switch. */
export function useDetectGridOnNewScenes(app: App | undefined): { detects: boolean; toggle: () => void } {
  const settings = SettingsService.forApp(app);
  const [detects, setDetects] = useState(() => settings?.get('detectGridOnNewScenes') ?? true);

  useEffect(() => {
    if (!settings) return;
    setDetects(settings.get('detectGridOnNewScenes'));
    return settings.onChange(() => setDetects(settings.get('detectGridOnNewScenes')));
  }, [settings]);

  return { detects, toggle: () => settings?.set('detectGridOnNewScenes', !detects) };
}
