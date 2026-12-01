import { createRenderDocumentLoader, LIVE_LOAD_TIMEOUT_MS, type RenderRemoteDocument } from './render-document-loader';

const V080_CONTEXT = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';
const UNBUNDLED = 'https://example.com/unbundled.jsonld';
const BUNDLED_CONTEXT = { '@context': { bundled: 'https://example.com/bundled#' } };

const findBundledV080 = () =>
  jest.fn(async (url: string) => (url === V080_CONTEXT ? JSON.parse(JSON.stringify(BUNDLED_CONTEXT)) : undefined));

const neverSettles = () => new Promise<RenderRemoteDocument>(() => undefined);

/** A promise the test settles by hand, to order the live load and the lookup. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Tracks whether a loader call has settled, without consuming its outcome. */
function track<T>(promise: Promise<T>) {
  const state = { settled: false };
  promise.then(
    () => (state.settled = true),
    () => (state.settled = true),
  );
  return state;
}

const fallbackWarnings = (warn: jest.SpyInstance) =>
  warn.mock.calls.filter(([message]) => String(message).startsWith('Rendering with the bundled copy'));

describe('createRenderDocumentLoader', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
    jest.useRealTimers();
  });

  it('returns the live document as it is and never reads the bundle when the live load succeeds', async () => {
    const liveDocument = {
      contextUrl: 'https://example.com/alternate',
      documentUrl: V080_CONTEXT,
      document: { marker: 'live' },
    };
    const findBundled = findBundledV080();
    const load = createRenderDocumentLoader({ live: async () => liveDocument, findBundled });

    await expect(load(V080_CONTEXT)).resolves.toBe(liveDocument);
    expect(findBundled).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('serves the bundled 0.8.0 context under the requested URL, with one warning, when the live load rejects', async () => {
    const load = createRenderDocumentLoader({
      live: async () => {
        throw new Error('HTTP 403');
      },
      findBundled: findBundledV080(),
    });

    await expect(load(V080_CONTEXT)).resolves.toEqual({
      contextUrl: null,
      documentUrl: V080_CONTEXT,
      document: BUNDLED_CONTEXT,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(V080_CONTEXT);
  });

  it('rethrows the live error for a URL the bundle does not carry', async () => {
    const liveError = new Error('HTTP 404');
    const load = createRenderDocumentLoader({
      live: async () => {
        throw liveError;
      },
      findBundled: findBundledV080(),
    });

    await expect(load(UNBUNDLED)).rejects.toBe(liveError);
    expect(warn).not.toHaveBeenCalled();
  });

  it('rethrows the live error when the bundle lookup itself fails', async () => {
    const liveError = new Error('HTTP 403');
    const load = createRenderDocumentLoader({
      live: async () => {
        throw liveError;
      },
      findBundled: async () => {
        throw new Error('chunk failed to load');
      },
    });

    await expect(load(V080_CONTEXT)).rejects.toBe(liveError);
  });

  it('serves the bundled 0.8.0 context once the live load has hung for the timeout', async () => {
    jest.useFakeTimers();
    const load = createRenderDocumentLoader({ live: neverSettles, findBundled: findBundledV080() });

    const result = load(V080_CONTEXT);
    await jest.advanceTimersByTimeAsync(LIVE_LOAD_TIMEOUT_MS);

    await expect(result).resolves.toEqual({ contextUrl: null, documentUrl: V080_CONTEXT, document: BUNDLED_CONTEXT });
    expect(LIVE_LOAD_TIMEOUT_MS).toBe(10_000);
  });

  it('does not fall back before the timeout', async () => {
    jest.useFakeTimers();
    const findBundled = findBundledV080();
    const load = createRenderDocumentLoader({ live: neverSettles, findBundled });

    void load(V080_CONTEXT);
    await jest.advanceTimersByTimeAsync(LIVE_LOAD_TIMEOUT_MS - 1);

    expect(findBundled).not.toHaveBeenCalled();
  });

  it('keeps waiting on a hung live load for a URL the bundle does not carry, and returns its answer', async () => {
    jest.useFakeTimers();
    let answer!: (document: RenderRemoteDocument) => void;
    const liveDocument = { documentUrl: UNBUNDLED, document: { marker: 'late live' } };
    const load = createRenderDocumentLoader({
      live: () => new Promise<RenderRemoteDocument>((resolve) => (answer = resolve)),
      findBundled: findBundledV080(),
    });

    let settled = false;
    const result = load(UNBUNDLED).finally(() => (settled = true));
    await jest.advanceTimersByTimeAsync(LIVE_LOAD_TIMEOUT_MS * 3);
    expect(settled).toBe(false);

    answer(liveDocument);
    await expect(result).resolves.toBe(liveDocument);
  });

  // A late live answer is what the reader would have got without the
  // fallback, so a slow lookup must not delay it or replace it.
  it('returns a live document that arrives after the timeout while a bundled copy is still being looked up', async () => {
    jest.useFakeTimers();
    const live = deferred<RenderRemoteDocument>();
    const lookup = deferred<Record<string, unknown> | undefined>();
    const liveDocument = { documentUrl: V080_CONTEXT, document: { marker: 'late live' } };
    const load = createRenderDocumentLoader({ live: () => live.promise, findBundled: () => lookup.promise });

    const result = load(V080_CONTEXT);
    const state = track(result);
    await jest.advanceTimersByTimeAsync(11_000);
    live.resolve(liveDocument);
    await jest.advanceTimersByTimeAsync(0);
    expect(state.settled).toBe(true);
    lookup.resolve(BUNDLED_CONTEXT);

    await expect(result).resolves.toBe(liveDocument);
    expect(fallbackWarnings(warn)).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('serves a bundled copy found after the timeout while the live load is still pending, with one warning', async () => {
    jest.useFakeTimers();
    const live = deferred<RenderRemoteDocument>();
    const load = createRenderDocumentLoader({ live: () => live.promise, findBundled: findBundledV080() });

    const result = load(V080_CONTEXT);
    await jest.advanceTimersByTimeAsync(LIVE_LOAD_TIMEOUT_MS);
    live.resolve({ documentUrl: V080_CONTEXT, document: { marker: 'late live' } });

    await expect(result).resolves.toEqual({ contextUrl: null, documentUrl: V080_CONTEXT, document: BUNDLED_CONTEXT });
    expect(fallbackWarnings(warn)).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('returns a late live document, with no warning, for a URL the bundle does not carry', async () => {
    jest.useFakeTimers();
    const live = deferred<RenderRemoteDocument>();
    const liveDocument = { documentUrl: UNBUNDLED, document: { marker: 'late live' } };
    const load = createRenderDocumentLoader({ live: () => live.promise, findBundled: findBundledV080() });

    const result = load(UNBUNDLED);
    await jest.advanceTimersByTimeAsync(11_000);
    live.resolve(liveDocument);

    await expect(result).resolves.toBe(liveDocument);
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps waiting on a hung live load after the lookup misses, with no warning and no timer left running', async () => {
    jest.useFakeTimers();
    const findBundled = findBundledV080();
    const load = createRenderDocumentLoader({ live: neverSettles, findBundled });

    const state = track(load(UNBUNDLED));
    await jest.advanceTimersByTimeAsync(LIVE_LOAD_TIMEOUT_MS * 3);

    expect(findBundled).toHaveBeenCalledWith(UNBUNDLED);
    expect(state.settled).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  // A lookup can hang when the bundle chunk never finishes downloading.
  it('returns a live document that arrives after the timeout while the lookup never settles', async () => {
    jest.useFakeTimers();
    const live = deferred<RenderRemoteDocument>();
    const liveDocument = { documentUrl: V080_CONTEXT, document: { marker: 'late live' } };
    const load = createRenderDocumentLoader({
      live: () => live.promise,
      findBundled: () => new Promise(() => undefined),
    });

    const result = load(V080_CONTEXT);
    const state = track(result);
    await jest.advanceTimersByTimeAsync(11_000);
    live.resolve(liveDocument);
    await jest.advanceTimersByTimeAsync(0);
    expect(state.settled).toBe(true);

    await expect(result).resolves.toBe(liveDocument);
    expect(warn).not.toHaveBeenCalled();
  });

  it('rethrows the live error once the lookup has missed, when the live load fails after the timeout', async () => {
    jest.useFakeTimers();
    const live = deferred<RenderRemoteDocument>();
    const liveError = new Error('HTTP 503');
    const load = createRenderDocumentLoader({ live: () => live.promise, findBundled: findBundledV080() });

    const result = load(UNBUNDLED);
    const settled = expect(result).rejects.toBe(liveError);
    await jest.advanceTimersByTimeAsync(11_000);
    live.reject(liveError);

    await settled;
    expect(warn).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  // Without a bound, a fast live failure plus a hung lookup would leave the
  // reader on the loading spinner with nothing to report.
  it('rethrows an early live error once the lookup has run for the timeout without answering', async () => {
    jest.useFakeTimers();
    const liveError = new Error('HTTP 403');
    const load = createRenderDocumentLoader({
      live: async () => {
        throw liveError;
      },
      findBundled: () => new Promise(() => undefined),
    });

    const result = load(V080_CONTEXT);
    const state = track(result);
    const settled = expect(result).rejects.toBe(liveError);
    await jest.advanceTimersByTimeAsync(LIVE_LOAD_TIMEOUT_MS - 1);
    expect(state.settled).toBe(false);

    await jest.advanceTimersByTimeAsync(1);
    await settled;
    expect(warn).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    ['live', async (url: string) => ({ documentUrl: url, document: { marker: 'live' } })],
    [
      'bundled',
      async (): Promise<RenderRemoteDocument> => {
        throw new Error('HTTP 403');
      },
    ],
  ])('returns the requested URL as the documentUrl of a %s document', async (_source, live) => {
    const load = createRenderDocumentLoader({ live, findBundled: findBundledV080() });

    await expect(load(V080_CONTEXT)).resolves.toMatchObject({ documentUrl: V080_CONTEXT });
  });
});
