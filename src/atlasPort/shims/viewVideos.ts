// Stand-in for Atlas's pixi/video/viewVideos.ts @ 0.22.0 (AGPL-3.0) in the copies: only `videoFileKey`, what names a video file's content (a
// changed file is another video), which the art stills key on. The rest holds videos as Pixi textures: Tabletop has no Pixi.
import type { TFile } from 'obsidian';

export function videoFileKey(file: TFile): string {
  return `${file.path}|${file.stat.size}|${file.stat.mtime}`;
}
