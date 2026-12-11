// Stand-in for Atlas's pixi/animateViewport.ts @ 0.23.0 (AGPL-3.0) in the copies: Atlas's own glide subclasses
// pixi-viewport's Animate, a package Tabletop does not bundle. The viewport a copy glides is the running Atlas's own,
// so its own `animate` glides it, as Atlas before 0.23 did (without 0.23's carrying of a glide over a pane's resize).

/* eslint-disable @typescript-eslint/no-explicit-any */
export function animateViewport(viewport: any, options: any): void {
  viewport.animate(options);
}
