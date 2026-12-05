/**
 * A token whose art is a video (WebM, MP4, M4V…) in an initiative list. Atlas's own tracker puts the file in an `<img>`, which a
 * video does not fill, so the portrait is broken there; the board shows it as the token plays on the map instead: a muted, looped
 * `<video>` that starts by itself. Atlas's styles dress only `img` in a card (`styles.css`, "video portraits" here, restates them
 * for `video`). A GIF, WebP or PNG that moves animates in an `<img>` by itself.
 */
import { isVideoPath } from './textures';

/** The portrait of a video: it plays muted and looped, and takes no pointer or focus from its card. */
export function videoPortrait(doc: Document, src: string): HTMLVideoElement {
  const video = doc.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.autoplay = true;
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.preload = 'auto';
  video.draggable = false;
  video.tabIndex = -1;
  video.setAttribute('aria-hidden', 'true');
  video.src = src;
  // A browser that will not start it unseen leaves its first frame: nothing to report
  video.play()?.catch(() => undefined);
  return video;
}

/** Whether an `<img>`'s address is a video file's. */
const isVideoImage = (img: HTMLImageElement): boolean => img.getAttribute('src') !== null && isVideoPath(img.getAttribute('src') ?? '');

/** Puts a `<video>` in the place of every card portrait under `root` whose picture is a video file. */
export function swapVideoPortraits(root: ParentNode): void {
  for (const img of root.querySelectorAll<HTMLImageElement>('.atlas-initiative-card__art > img, .atlas-initiative-card__backdrop > img')) {
    if (!isVideoImage(img)) continue;
    const video = videoPortrait(img.ownerDocument, img.getAttribute('src') ?? '');
    video.className = img.className;
    img.replaceWith(video);
  }
}

/**
 * Keeps the portraits of a list drawn by someone else (Atlas's players' list, copied and never edited) in step: each drawing of its
 * cards is looked over. Returns the way to stop.
 */
export function watchVideoPortraits(root: HTMLElement): () => void {
  swapVideoPortraits(root);
  const win = root.ownerDocument.defaultView ?? window;
  const observer = new win.MutationObserver((records) => {
    if (records.some((record) => record.addedNodes.length > 0)) swapVideoPortraits(root);
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
