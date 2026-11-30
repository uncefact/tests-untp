import { jest } from '@jest/globals';
import { createInMemoryTtlCache } from '../cache/in-memory-ttl-cache.js';
import type { LoadedRemoteDocument } from '../loaders/jsonld-document-loader.js';
import { ResolverHttpError } from '../resolvers/errors.js';
import { findBundledArtefact } from '../bundle/lookup.js';
import { readFile } from 'node:fs/promises';

const resolveJsonDocument = jest.fn();

// Mock only the resolver boundary: real jsonld, real document loader, real
// cache. This pins the seam validateJsonLd's contextCache option promises:
// the cache outlives the per-call loader instance, so separate validateJsonLd
// calls sharing one cache resolve each remote @context once.
jest.unstable_mockModule('../resolvers/index.js', () => ({ resolveJsonDocument }));

const { validateJsonLd } = await import('./validate-jsonld.js');

const CONTEXT_URL = 'https://example.com/context';
const DOCUMENT = { '@context': CONTEXT_URL, name: 'Acme' };

describe('validateJsonLd contextCache reuse across calls', () => {
  beforeEach(() => {
    resolveJsonDocument.mockReset();
    resolveJsonDocument.mockResolvedValue({
      json: { '@context': { name: 'http://schema.org/name' } },
      finalUrl: CONTEXT_URL,
    } as never);
  });

  it('resolves a remote @context once across separate calls sharing one cache', async () => {
    const contextCache = createInMemoryTtlCache<LoadedRemoteDocument>({ ttlMs: 60_000 });
    await expect(validateJsonLd(DOCUMENT, { contextCache })).resolves.toBeUndefined();
    await expect(validateJsonLd(DOCUMENT, { contextCache })).resolves.toBeUndefined();
    expect(resolveJsonDocument).toHaveBeenCalledTimes(1);
  });

  it('re-resolves the remote @context per call without a shared cache', async () => {
    await expect(validateJsonLd(DOCUMENT)).resolves.toBeUndefined();
    await expect(validateJsonLd(DOCUMENT)).resolves.toBeUndefined();
    expect(resolveJsonDocument).toHaveBeenCalledTimes(2);
  });
});

describe('validateJsonLd over a v1 passport while the 0.8.0 context host refuses it', () => {
  // UNTP spec sample artefacts/samples/v0.8.0/dpp/DigitalProductPassport_battery_instance.json,
  // copied verbatim from https://opensource.unicc.org/un/unece/uncefact/spec-untp at commit
  // 4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300, the commit the 0.8.0 bundle is pinned to.
  const V080_CONTEXT = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';
  const VCDM_CONTEXT = 'https://www.w3.org/ns/credentials/v2';
  let sample: Record<string, unknown>;

  beforeAll(async () => {
    sample = JSON.parse(
      await readFile(new URL('./__fixtures__/DigitalProductPassport_battery_instance.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown>;
  });

  beforeEach(async () => {
    // The W3C host answers; the 0.8.0 context answers 403, as it did on 27 November 2026.
    const vcdm = await findBundledArtefact(VCDM_CONTEXT);
    resolveJsonDocument.mockReset();
    resolveJsonDocument.mockImplementation((async (url: string) => {
      if (url === VCDM_CONTEXT) return { json: vcdm, finalUrl: url };
      throw new ResolverHttpError(url, 403);
    }) as never);
  });

  it('expands the sample with the bundled context and reports the substitution once', async () => {
    // Protects: issuance and the worker validate a v1 passport while the context host is down.
    const onBundledFallback = jest.fn();
    await expect(validateJsonLd(sample, { onBundledFallback })).resolves.toBeUndefined();
    expect(onBundledFallback).toHaveBeenCalledTimes(1);
    expect(onBundledFallback).toHaveBeenCalledWith({ url: V080_CONTEXT, cause: expect.any(ResolverHttpError) });
  });

  it('still rejects a key the bundled context does not define', async () => {
    // Guards the case above against passing without expanding: safe mode must see the real context.
    await expect(validateJsonLd({ ...sample, foo: 'bar' })).rejects.toMatchObject({
      name: 'JsonLdExpansionFailedError',
    });
  });
});
