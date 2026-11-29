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

/** How long the live load may run before a bundled copy is served in its place. */
export const LIVE_LOAD_TIMEOUT_MS = 10_000;

const TIMED_OUT = Symbol('timed out');

/**
 * Builds the document loader the verify page passes to the renderer.
 *
 * Every URL is loaded live first, through `live`, and a live answer is
 * returned as it is. When the live load rejects, or has not settled after
 * {@link LIVE_LOAD_TIMEOUT_MS}, the bundled copy is served under the
 * requested URL with one console warning, so a credential still renders
 * while the vocabulary host is down or refusing requests. For a URL the
 * bundle does not carry, a rejection is rethrown and a slow live load is
 * waited on, exactly as without this loader. Nothing is cached here.
 *
 * The browser fallback does not read `BUNDLED_ARTEFACTS_FALLBACK`; that
 * setting governs the server-side loaders only.
 *
 * @see ../../../../../docs/adrs/002-vckit-renderer-shim-for-untp-iri-expansion.md
 */
export function createRenderDocumentLoader({ live, findBundled }: RenderDocumentLoaderDeps): RenderDocumentLoader {
  // A lookup failure (for example the bundle chunk failing to download) must
  // not replace the live outcome, so it is reported and treated as absent.
  const bundled = async (url: string, reason: string): Promise<RenderRemoteDocument | undefined> => {
    let document: Record<string, unknown> | undefined;
    try {
      document = await findBundled(url);
    } catch (lookupError) {
      console.warn(`Could not read the bundled copy of ${url}:`, lookupError);
      return undefined;
    }
    if (document === undefined) return undefined;
    console.warn(`Rendering with the bundled copy of ${url} because ${reason}.`);
    return { contextUrl: null, documentUrl: url, document };
  };

  return async (url) => {
    const liveLoad = live(url);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = await Promise.race([
      liveLoad.then(
        (document) => ({ document }),
        (error: unknown) => ({ error }),
      ),
      new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), LIVE_LOAD_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);

    if (first === TIMED_OUT) {
      return (
        (await bundled(url, `loading it live took longer than ${LIVE_LOAD_TIMEOUT_MS / 1000} seconds`)) ?? liveLoad
      );
    }
    if ('document' in first) return first.document;
    const fallback = await bundled(url, `loading it live failed (${String(first.error)})`);
    if (fallback) return fallback;
    throw first.error;
  };
}
