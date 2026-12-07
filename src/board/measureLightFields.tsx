/**
 * The two rows under a kept area's *Gives light* switch (Atlas's `MeasureLook.tsx`): the bright and dim ranges, typed or dragged on
 * one slider, and the flicker. They are Atlas's own fields (`RangeFields`, `FlickerField`, copied by the port sync), mounted in the
 * measurement popover's markup, which is made without React. A slider drag is one undo step (Atlas's `useGestureTransactions`).
 */
import '../atlasPort/installHost';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { maxLightRange } from '../atlasPort/app/lighting/lightRanges';
import type { UnitScale } from '../atlasPort/app/lighting/lightingUnits';
import { TooltipProvider } from '../atlasPort/app/packages/components/primitives/tooltip';
import { FlickerField, RangeFields } from '../atlasPort/app/pixi/lighting/lightPopoverFields';
import { useGestureTransactions } from '../atlasPort/app/pixi/lighting/useGestureTransactions';
import type { LightEmission } from '../atlasPort/app/types/lightingTypes';

/** What the fields read of the map and write to Atlas. */
export interface LightFieldsProps {
  emission: LightEmission;
  /** "ft", "m" or nothing. */
  unit: string;
  /** Game units one grid cell spans. */
  unitDistance: number;
  scale: UnitScale;
  /** Atlas's view store holding the map (its history); null where Atlas holds none (a drag is then as many steps as writes). */
  store: { getState(): unknown } | null;
  /** The light as it was edited to: one write. */
  onChange(light: LightEmission): void;
}

const NO_STORE = { getState: () => ({}) };

function LightFields({ emission, unit, unitDistance, scale, store, onChange }: LightFieldsProps): React.ReactElement {
  const { onSliderPointerDown } = useGestureTransactions((store ?? NO_STORE) as never);
  const relight = (light: LightEmission): void => {
    if (light !== emission) onChange(light);
  };
  return (
    <TooltipProvider delayDuration={300}>
      <RangeFields emission={emission} unit={unit} unitDistance={unitDistance} maxRange={maxLightRange(scale)} onChange={relight} onSliderPointerDown={onSliderPointerDown} />
      <FlickerField emission={emission} onChange={relight} />
    </TooltipProvider>
  );
}

/** A React root in `host` that shows the fields and shows them again as the light changes (a drag keeps its slider). */
export class LightFieldsRoot {
  private readonly root: Root;

  constructor(host: HTMLElement) {
    this.root = createRoot(host);
  }

  render(props: LightFieldsProps): void {
    this.root.render(<LightFields {...props} />);
  }

  unmount(): void {
    this.root.unmount();
  }
}
