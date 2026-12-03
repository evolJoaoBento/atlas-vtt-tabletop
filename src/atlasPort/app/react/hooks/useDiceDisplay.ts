// Atlas source: src/app/react/hooks/useDiceDisplay.ts @ 0.22.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import { useEffect, useState } from 'react';
import type { App } from 'obsidian';
import type { DiceDisplay } from '../../dice3d/diceDisplay';
import { SettingsService } from '../../../shims/settingsService';

/** How rolls are shown, kept current as the setting changes. */
export function useDiceDisplay(app: App | undefined): DiceDisplay {
  const settings = SettingsService.forApp(app);
  const [display, setDisplay] = useState<DiceDisplay>(() => settings?.get('diceDisplay') ?? 'full');

  useEffect(() => {
    if (!settings) return;
    setDisplay(settings.get('diceDisplay'));
    return settings.onChange(() => setDisplay(settings.get('diceDisplay')));
  }, [settings]);

  return display;
}

/** How loud dice sound, 0 (silent) to 1, kept current as the setting changes. */
export function useDiceVolume(app: App | undefined): number {
  const settings = SettingsService.forApp(app);
  const [volume, setVolume] = useState(() => settings?.get('diceVolume') ?? 1);

  useEffect(() => {
    if (!settings) return;
    setVolume(settings.get('diceVolume'));
    return settings.onChange(() => setVolume(settings.get('diceVolume')));
  }, [settings]);

  return volume;
}
