// Stand-in for Atlas's imageProcessing/imageWorker.ts @ 0.21.3 (AGPL-3.0), which Vite bundles inline as a web worker
// (`?worker&inline`). Tabletop's build makes no workers: this runs the same job (`renderImageJob`) on the main thread behind
// the Worker interface Atlas's `ImageWorkerPool` speaks, with the same replies. Only the asset manager's collection export
// and covers reach it, a picture at a time.
import { BandUnsupportedError } from '../app/imageProcessing/band/bandTypes';
import { renderImageJob, SourceDecodeError } from '../app/imageProcessing/imageRenderer';

export default class MainThreadImageWorker extends EventTarget {
  private stopped = false;

  constructor(_options?: { name?: string }) {
    super();
  }

  postMessage(request: { id: number; job: unknown }, _transfer?: unknown[]): void {
    const { id, job } = request;
    const reply = (data: unknown): void => {
      if (!this.stopped) this.dispatchEvent(new MessageEvent('message', { data }));
    };
    // After the caller's turn, as a worker's reply comes.
    queueMicrotask(() => {
      (renderImageJob as (job: unknown) => Promise<unknown>)(job).then(
        (result) => reply({ id, ok: true, result }),
        (error: unknown) => reply({
          id,
          ok: false,
          message: error instanceof Error ? error.message : 'Could not process the image.',
          decodeFailed: error instanceof SourceDecodeError,
          unsupported: error instanceof BandUnsupportedError ? (error as { reason?: unknown }).reason : undefined,
        }),
      );
    });
  }

  terminate(): void {
    this.stopped = true;
  }
}
