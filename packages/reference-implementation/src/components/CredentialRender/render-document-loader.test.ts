import { createRenderDocumentLoader, LIVE_LOAD_TIMEOUT_MS, type RenderRemoteDocument } from './render-document-loader';

const V080_CONTEXT = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';
const UNBUNDLED = 'https://example.com/unbundled.jsonld';
const BUNDLED_CONTEXT = { '@context': { bundled: 'https://example.com/bundled#' } };

const findBundledV080 = () =>
  jest.fn(async (url: string) => (url === V080_CONTEXT ? JSON.parse(JSON.stringify(BUNDLED_CONTEXT)) : undefined));

const neverSettles = () => new Promise<RenderRemoteDocument>(() => undefined);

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
});
