/**
 * How a beam's side fades on the board's spot lamps, from what Atlas fades it by (`lightMapShader.ts`'s `inCone`):
 * a beam fades over its soft edge, `BEAM_EDGE` of its half-width, and with an inner angle (`beamInner`, `innerShare`)
 * from that angle to its sides, never more sharply than its edge: the wider of the two fades holds. A spot lamp's
 * penumbra is the share of its half-angle it fades over, from full light at `half * (1 - penumbra)` to none at `half`.
 * Pure.
 */
import { BEAM_EDGE } from '../atlasPort/app/lighting/lightingConstants';
import { beamInner } from '../atlasPort/app/lighting/lightBeam';

/**
 * The soft edge of a beam `degrees` wide as a share of its half-angle, near the light (Atlas's edge there is `BEAM_EDGE` of the
 * half-width across, `beamEdge`; across a half-width of `d * sin(half)` that is `BEAM_EDGE * sin(half) / half` of the half-angle,
 * the half-angle taken as the dark wedge's behind a beam wider than a half turn). Far from the light Atlas caps the edge in world
 * pixels, so its angle narrows there; a lamp has one penumbra for all its reach and takes the near value.
 */
export function edgePenumbra(degrees: number): number {
  const half = (degrees * Math.PI) / 360;
  if (!(half > 0)) return 0;
  return Math.min(1, (BEAM_EDGE * Math.sin(Math.min(half, Math.PI - half))) / half);
}

/** A beam's penumbra (0 to 1): its soft edge, or the fade its inner angle asks for where that is wider; `angle` and `inner` are degrees. */
export function beamPenumbra(angle: number, inner?: number | null): number {
  const edge = edgePenumbra(angle);
  const core = beamInner({ angle, ...(inner != null && { innerAngle: inner }) });
  if (core === undefined) return edge;
  return Math.min(1, Math.max(edge, 1 - core / angle));
}
