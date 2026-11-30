/** A JSON-LD remote document, in the shape the renderer's document loader returns. */
export interface RenderRemoteDocument {
  contextUrl?: string | null;
  documentUrl: string;
  document: unknown;
}

export type RenderDocumentLoader = (url: string) => Promise<RenderRemoteDocument>;

/** Dependencies of {@link createRenderDocumentLoader}. */
export interface RenderDocumentLoaderDeps {
  /** The renderer's own built-in loader, tried first for every URL. */
  live: RenderDocumentLoader;
  /** The bundled copy of the artefact published at a URL, or `undefined` when the bundle does not carry it. */
  findBundled: (url: string) => Promise<Record<string, unknown> | undefined>;
}

/**
 * How long the live load may run before the bundled copy is looked up, and
 * how long a lookup may run after the live load has failed before that
 * failure is reported.
 */
export const LIVE_LOAD_TIMEOUT_MS = 10_000;

const TIMED_OUT = Symbol('timed out');

type BundledCopy = Record<string, unknown>;
type LiveOutcome = { document: RenderRemoteDocument } | { error: unknown };

/**
 * Builds the document loader the verify page passes to the renderer.
 *
 * Every URL is loaded live first, through `live`, and a live document is
 * returned as it is, whenever it arrives. The bundled copy is looked up
 * when the live load rejects, or has not settled after
 * {@link LIVE_LOAD_TIMEOUT_MS}:
 *
 * - After the timeout, the first usable answer wins. A live document is
 *   returned; a bundled copy found while the live load is still pending is
 *   served instead; a lookup that misses or fails leaves the call waiting
 *   on the live load, whose document or failure the caller then gets.
 * - After a live failure, the bundled copy is served if the lookup finds
 *   one within {@link LIVE_LOAD_TIMEOUT_MS}. Otherwise the original live
 *   failure is thrown, so a lookup that never answers cannot hide it.
 *
 * A served bundled copy carries the requested URL as its `documentUrl` and
 * is announced with one console warning, so a credential still renders
 * while the vocabulary host is down or refusing requests. Nothing is cached
 * here.
 *
 * The browser fallback does not read `BUNDLED_ARTEFACTS_FALLBACK`; that
 * setting governs the server-side loaders only.
 *
 * @see ../../../../../docs/adrs/002-vckit-renderer-shim-for-untp-iri-expansion.md
 */
export function createRenderDocumentLoader({ live, findBundled }: RenderDocumentLoaderDeps): RenderDocumentLoader {
  // A lookup failure (for example the bundle chunk failing to download) must
  // not replace the live outcome, so it is reported and treated as absent.
  const lookUp = async (url: string): Promise<BundledCopy | undefined> => {
    try {
      return await findBundled(url);
    } catch (lookupError) {
      console.warn(`Could not read the bundled copy of ${url}:`, lookupError);
      return undefined;
    }
  };

  const serve = (url: string, document: BundledCopy, reason: string): RenderRemoteDocument => {
    console.warn(`Rendering with the bundled copy of ${url} because ${reason}.`);
    return { contextUrl: null, documentUrl: url, document };
  };

  return async (url) => {
    const liveOutcome: Promise<LiveOutcome> = live(url).then(
      (document) => ({ document }),
      (error: unknown) => ({ error }),
    );
    // At most one timer runs at a time, and none outlives the call.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = () =>
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), LIVE_LOAD_TIMEOUT_MS);
      });

    try {
      const first = await Promise.race([liveOutcome, timeout()]);
      clearTimeout(timer);
      if (first !== TIMED_OUT && 'document' in first) return first.document;

      const lookup = lookUp(url);
      let failure: { error: unknown };
      if (first === TIMED_OUT) {
        const bundledOrLive = lookup.then((copy): LiveOutcome | { copy: BundledCopy } | Promise<LiveOutcome> =>
          copy ? { copy } : liveOutcome,
        );
        const winner = await Promise.race([liveOutcome, bundledOrLive]);
        if ('document' in winner) return winner.document;
        if ('copy' in winner) {
          return serve(url, winner.copy, `loading it live took longer than ${LIVE_LOAD_TIMEOUT_MS / 1000} seconds`);
        }
        failure = winner;
      } else {
        failure = first;
      }

      const copy = await Promise.race([lookup, timeout()]);
      if (copy !== TIMED_OUT && copy !== undefined) {
        return serve(url, copy, `loading it live failed (${String(failure.error)})`);
      }
      throw failure.error;
    } finally {
      clearTimeout(timer);
    }
  };
}
