/**
 * Atlas's chip over the lit hex (`hexLinkChip.ts`, its pixi capsule): the hex's number in bold and the name of the note
 * linked there, side by side in a rounded capsule of the token UI's badge colours, 13 px Inter, `spacing.s` of padding.
 * On the board it is a sprite that keeps its size on screen, standing over the top of the hex with a gap of 6 screen pixels.
 */
import * as THREE from 'three';
import { canvasBadgeColors, isDarkTheme } from '../atlasPort/app/pixi/utils/canvasBadgeColors';
import { uiCorner } from '../atlasPort/app/pixi/utils/squareCorners';
import { spacing } from '../atlasPort/app/styles/designTokens';
import { canvasTexture } from './textures';

const FONT_SIZE = 13;
const FONT_FAMILY = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
/** Between the chip and the top of its hex, in screen pixels (Atlas's `CHIP_GAP`). */
export const CHIP_GAP = 6;

export interface PinChipContent {
  number?: string | undefined;
  title?: string | undefined;
}

export interface PinChip {
  texture: THREE.CanvasTexture;
  /** Its size on screen, in CSS pixels. */
  width: number;
  height: number;
}

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/** The chip's picture; null when there is nothing to name. */
export function pinChipTexture({ number, title }: PinChipContent): PinChip | null {
  if (!number && !title) return null;
  const colors = canvasBadgeColors();
  const parts = [
    ...(number ? [{ text: number, font: `bold ${FONT_SIZE}px ${FONT_FAMILY}` }] : []),
    ...(title ? [{ text: title, font: `normal ${FONT_SIZE}px ${FONT_FAMILY}` }] : []),
  ];
  const probe = createEl('canvas').getContext('2d')!;
  const widths = parts.map((part) => { probe.font = part.font; return probe.measureText(part.text).width; });
  const contentWidth = widths.reduce((sum, width) => sum + width, 0) + spacing.s * (parts.length - 1);
  const contentHeight = Math.ceil(FONT_SIZE * 1.2);
  const width = Math.ceil(contentWidth + 2 * spacing.s);
  const height = contentHeight + 2 * spacing.s;
  const resolution = Math.max(2, window.devicePixelRatio || 1);
  const texture = canvasTexture(width * resolution, height * resolution, (context) => {
    context.scale(resolution, resolution);
    context.beginPath();
    context.roundRect(0.25, 0.25, width - 0.5, height - 0.5, uiCorner((height - 0.5) / 2));
    context.globalAlpha = 0.95;
    context.fillStyle = css(colors.background);
    context.fill();
    context.globalAlpha = isDarkTheme() ? 0.4 : 0.3;
    context.lineWidth = 0.5;
    context.strokeStyle = css(colors.stroke);
    context.stroke();
    context.globalAlpha = 1;
    context.fillStyle = css(colors.stroke);
    context.textBaseline = 'middle';
    let x = spacing.s;
    parts.forEach((part, i) => {
      context.font = part.font;
      context.fillText(part.text, x, height / 2 + 0.5);
      x += widths[i]! + spacing.s;
    });
  });
  return { texture, width, height };
}

/** The chip as a sprite standing at `at` (a point of the map, height included), its bottom centre `CHIP_GAP` screen pixels over it. */
export function pinChipSprite(chip: PinChip, content: PinChipContent, at: { x: number; y: number; z: number }): THREE.Sprite {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: chip.texture, sizeAttenuation: false, transparent: true, depthTest: false }));
  sprite.name = 'atlas-tabletop-pin-chip';
  sprite.renderOrder = 31;
  sprite.center.set(0.5, -CHIP_GAP / chip.height);
  sprite.position.set(at.x, at.y, at.z);
  sprite.userData.chip = { width: chip.width, height: chip.height, number: content.number, title: content.title };
  return sprite;
}
