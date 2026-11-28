// Atlas source: src/app/campaigns/campaignValues.ts @ 0.21.3 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
/** Readers of single values in a campaign file, which may hold anything. */

/** The longest asset id a campaign refers to. */
export const MAX_ASSET_ID = 200;

/** A time in milliseconds since the epoch. */
export const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Whether `value` can be an asset id a campaign refers to. */
export const isAssetId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_ASSET_ID;
