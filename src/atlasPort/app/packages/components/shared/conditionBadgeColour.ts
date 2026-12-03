// Atlas source: src/app/packages/components/shared/conditionBadgeColour.ts @ 0.22.0 (AGPL-3.0, copied for Tabletop by npm run sync:atlas; do not edit).
// @ts-nocheck
/** A badge colour (0xRRGGBB) as CSS reads it. */
export function badgeColour(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}
