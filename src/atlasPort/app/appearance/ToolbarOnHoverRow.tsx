// Atlas source: src/app/appearance/ToolbarOnHoverRow.tsx @ 0.23.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import React from 'react';
import type { App } from 'obsidian';
import { SettingsService } from '../../shims/settingsService';
import { useAtlasSettings } from '../keyboard/useMapHotkeys';
import { SettingToggleRow } from '../react/components/command-palette/SettingRows';
import { t } from '../../shims/i18n';

/** Whether the map's bars hide until the pointer comes near them (`useChromeAutoHide`), for every map of the vault. */
export function ToolbarOnHoverRow({ app }: { app: App }): React.JSX.Element {
  const settings = useAtlasSettings(SettingsService.forApp(app));
  const on = settings?.get('toolbarAutoHide') === true;
  return (
    <div className="atlas-appearance-toggle">
      <SettingToggleRow
        label={t('toolbarEdit.showOnHover')}
        hint={t('appearance.toolbarOnHoverHint')}
        value={on}
        disabled={!settings}
        onToggle={() => settings?.set('toolbarAutoHide', !on)}
      />
    </div>
  );
}
