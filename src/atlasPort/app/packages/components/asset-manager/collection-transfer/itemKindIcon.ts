// Atlas source: src/app/packages/components/asset-manager/collection-transfer/itemKindIcon.ts @ 0.22.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import { Dices, ScrollText, Shapes, type LucideIcon } from 'lucide-react';
import type { ItemKind } from '../../../../services/itemBundle/itemBundleFormat';

/** The glyph of each kind of single Atlas file, wherever one is shown on its own. */
export const ITEM_KIND_ICON: Readonly<Record<ItemKind, LucideIcon>> = {
  'statblock-template': ScrollText,
  'system-preset': Shapes,
  'dice-set': Dices,
};
