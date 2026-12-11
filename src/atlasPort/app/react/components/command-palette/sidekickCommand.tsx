// Atlas source: src/app/react/components/command-palette/sidekickCommand.tsx @ 0.23.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import React from 'react';
import { Smartphone } from 'lucide-react';
import { t } from '../../../../shims/i18n';
import type { CommandOption } from './types';

/** The palette's way to Sidekick: it opens the DM screen with Sidekick's panel and closes the palette. */
export function sidekickCommand(open: () => void, close: () => void): CommandOption {
  return {
    id: 'open-sidekick',
    icon: <Smartphone />,
    label: t('gmScreen.open', { name: t('gmScreen.name') }),
    keywords: ['sidekick', 'phone', 'tablet', 'remote', 'qr', 'companion', 'second screen', 'dm screen'],
    section: 'tools',
    action: () => {
      open();
      close();
    },
  };
}
