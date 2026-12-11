// Atlas source: src/app/packages/components/asset-manager/collection-transfer/transferScroll.ts @ 0.23.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
import { createContext, useContext } from 'react';

/** The dialog pane that scrolls; virtual lists inside it render only the rows it shows. */
export const TransferScrollContext = createContext<HTMLElement | null>(null);

export const useTransferScroller = (): HTMLElement | null => useContext(TransferScrollContext);
