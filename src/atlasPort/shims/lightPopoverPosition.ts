/**
 * Where Atlas's light popover and light zone popover stand on the 3D board. On Atlas's map (`useLightPopoverPosition.ts`) a popover
 * stands beside its marker, clear of the light's rings, placed on the map's own frame clock; on the board the light is a bulb in the
 * scene and the zone a handle on the floor, so the board says where they are on the screen (`PopoverAnchors`, from the Wall tool) and
 * the popover stands beside that point, on the side with room, following the camera while it is open.
 */
import { createContext, useCallback, useContext, useLayoutEffect } from 'react';
import type React from 'react';
import { placeLightPopover, type PopoverChoice } from '../app/pixi/lighting/lightPopoverPlacement';

/** A place on the screen (client pixels) a popover stands beside, and the radius of what is there. */
export interface PopoverAnchor {
  x: number; y: number; radius: number;
  /** A light's: how far its bright ring reaches on the screen, and where the handles of its rings are (client pixels): Atlas's `placeLightPopover` keeps clear of them. */
  bright?: number;
  handles?: readonly { x: number; y: number }[];
}

/** What the board knows of where lights and zones are on the screen. */
export interface PopoverAnchors {
  anchor(kind: 'light' | 'zone' | 'opening', id: string): PopoverAnchor | null;
}

export const PopoverAnchorContext = createContext<PopoverAnchors | null>(null);

/** Between the marker's edge and the popover. */
const GAP = 14;
/** Between the popover and the window's edge. */
const MARGIN = 8;

/** Where a popover of `size` goes beside `anchor` in a window of `area`: to its right where it fits, else its left, kept inside. */
export function popoverPlace(anchor: PopoverAnchor, size: { width: number; height: number }, area: { width: number; height: number }): { x: number; y: number } {
  const right = anchor.x + anchor.radius + GAP;
  const left = anchor.x - anchor.radius - GAP - size.width;
  const x = right + size.width + MARGIN <= area.width ? right : left >= MARGIN ? left : Math.max(MARGIN, Math.min(area.width - size.width - MARGIN, right));
  const y = Math.max(MARGIN, Math.min(area.height - size.height - MARGIN, anchor.y - size.height / 2));
  return { x: Math.round(x), y: Math.round(y) };
}

/** Between a light's marker, or its bright ring, and the popover (Atlas's `GAP`). */
const LIGHT_GAP = 12;

/**
 * Keeps a light's popover where Atlas's `placeLightPopover` puts it: beyond the bright ring where there is room, clear of the
 * ring handles, keeping its side while that holds. It follows the camera (placed again when the bulb moves on the screen); the
 * ring and the handles it keeps clear of are those it found when it took its place, as on Atlas's map.
 */
function useAtLight(ref: React.RefObject<HTMLElement | null>, id: string): void {
  const anchors = useContext(PopoverAnchorContext);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !anchors) return undefined;
    const win = element.ownerDocument.defaultView;
    if (!win) return undefined;
    let frame = 0;
    let last = '';
    let choice: PopoverChoice | null = null;
    let ring = 0;
    const place = (): void => {
      const anchor = anchors.anchor('light', id);
      if (anchor) {
        const size = { width: element.offsetWidth, height: element.offsetHeight };
        const key = `${anchor.x},${anchor.y},${anchor.bright},${size.width},${size.height},${win.innerWidth},${win.innerHeight}`;
        if (key !== last) {
          last = key;
          const area = { width: win.innerWidth, height: win.innerHeight };
          const bright = anchor.bright ?? 0;
          if (!choice) ring = bright;
          const input = { anchor: { x: anchor.x, y: anchor.y }, markerClearance: anchor.radius + LIGHT_GAP, bright, size, area, handles: anchor.handles ?? [] };
          let placement = placeLightPopover({ ...input, ringClearance: ring + LIGHT_GAP, current: choice });
          if (choice && !placement.kept) {
            ring = bright;
            placement = placeLightPopover({ ...input, ringClearance: ring + LIGHT_GAP, current: null });
          }
          choice = placement.choice;
          element.style.translate = `${placement.x}px ${placement.y}px`;
          element.style.transformOrigin = `${placement.origin.x}px ${placement.origin.y}px`;
        }
      }
      frame = win.requestAnimationFrame(place);
    };
    place();
    return () => win.cancelAnimationFrame(frame);
  }, [ref, anchors, id]);
}

/** Keeps the popover in `ref` beside the anchor of `id`, a frame behind the camera at most. */
function useBesideAnchor(ref: React.RefObject<HTMLElement | null>, kind: 'light' | 'zone' | 'opening', id: string): void {
  const anchors = useContext(PopoverAnchorContext);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !anchors) return undefined;
    const win = element.ownerDocument.defaultView;
    if (!win) return undefined;
    let frame = 0;
    let last = '';
    const place = (): void => {
      const anchor = anchors.anchor(kind, id);
      if (anchor) {
        const spot = popoverPlace(anchor, { width: element.offsetWidth, height: element.offsetHeight }, { width: win.innerWidth, height: win.innerHeight });
        const key = `${spot.x},${spot.y}`;
        if (key !== last) {
          last = key;
          element.style.translate = `${spot.x}px ${spot.y}px`;
          element.style.transformOrigin = `${anchor.x - spot.x}px ${anchor.y - spot.y}px`;
        }
      }
      frame = win.requestAnimationFrame(place);
    };
    place();
    return () => win.cancelAnimationFrame(frame);
  }, [ref, anchors, kind, id]);
}

/** The popover of the light `lightId`. The function it returns is for when the beam was set and let go: the board's popover does not move for it. */
export function useLightPopoverPosition(ref: React.RefObject<HTMLElement | null>, lightId: string, _unitDistance: number): () => void {
  useAtLight(ref, lightId);
  return useCallback(() => undefined, []);
}

/** The popover of the light zone `zoneId`, beside the zone's handle. */
export function useZonePopoverPosition(ref: React.RefObject<HTMLElement | null>, zoneId: string): void {
  useBesideAnchor(ref, 'zone', zoneId);
}

/** The popover of an opening (or floor) of a level, beside its badge: the board says where the badge is on the screen. */
export function useMapPopoverPosition(ref: React.RefObject<HTMLElement | null>, surfaceId: string, _where: unknown): void {
  useBesideAnchor(ref, 'opening', surfaceId);
}
