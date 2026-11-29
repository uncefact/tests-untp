import { findBundledArtefact, normaliseArtefactUrl } from './lookup.js';

// The refresh script is plain ESM JavaScript outside `src/`, so it is loaded
// at runtime rather than imported statically (tsc's rootDir is `src`).
const scriptUrl = new URL('../../scripts/refresh-artefacts.mjs', import.meta.url).href;
const { canonicalise } = (await import(scriptUrl)) as {
  canonicalise: (value: unknown) => unknown;
};

describe('normaliseArtefactUrl', () => {
  it.each([
    ['https://vocabulary.uncefact.org/untp/0.7.0/context/', 'https://vocabulary.uncefact.org/untp/0.7.0/context'],
    ['https://VOCABULARY.uncefact.org/untp/0.7.0/context', 'https://vocabulary.uncefact.org/untp/0.7.0/context'],
    [
      'https://untp.unece.org/artefacts/schema/v0.7.0/dpp/DigitalProductPassport.json#frag',
      'https://untp.unece.org/artefacts/schema/v0.7.0/dpp/DigitalProductPassport.json',
    ],
  ])('%s -> %s', (input, expected) => {
    expect(normaliseArtefactUrl(input)).toBe(expected);
  });
});

describe('findBundledArtefact', () => {
  it('returns the bundled v0.7.0 DPP schema for its published URL', async () => {
    const schema = (await findBundledArtefact(
      'https://untp.unece.org/artefacts/schema/v0.7.0/dpp/DigitalProductPassport.json',
    )) as { $id?: string; title?: string } | undefined;
    expect(schema).toBeDefined();
    expect(JSON.stringify(schema)).toContain('DigitalProductPassport');
  });

  it('matches the unified 0.7.0 context with or without its trailing slash', async () => {
    const withSlash = await findBundledArtefact('https://vocabulary.uncefact.org/untp/0.7.0/context/');
    const without = await findBundledArtefact('https://vocabulary.uncefact.org/untp/0.7.0/context');
    expect(withSlash).toBeDefined();
    expect(without).toEqual(withSlash);
    expect(Object.keys(withSlash as object)).toContain('@context');
  });

  it('returns the VCDM v2 context and schema', async () => {
    const context = (await findBundledArtefact('https://www.w3.org/ns/credentials/v2')) as Record<string, unknown>;
    expect(Object.keys(context)).toContain('@context');
    expect(
      await findBundledArtefact(
        'https://w3c.github.io/vc-data-model/schema/verifiable-credential/verifiable-credential-schema.json',
      ),
    ).toBeDefined();
  });

  it('returns the legacy 0.6.0 DPP schema and context', async () => {
    expect(
      await findBundledArtefact('https://test.uncefact.org/vocabulary/untp/dpp/untp-dpp-schema-0.6.0.json'),
    ).toBeDefined();
    expect(await findBundledArtefact('https://test.uncefact.org/vocabulary/untp/dpp/0.6.0/context/')).toBeDefined();
  });

  it('returns undefined for a version or host the bundle does not carry', async () => {
    expect(
      await findBundledArtefact('https://untp.unece.org/artefacts/schema/v9.9.9/dpp/DigitalProductPassport.json'),
    ).toBeUndefined();
    expect(
      await findBundledArtefact('https://aatp.foodagility.com/schema/aatp-dlp-schema-0.4.1-beta1.json'),
    ).toBeUndefined();
  });

  it('carries every artefact the manifest lists', async () => {
    const { readFile } = await import('node:fs/promises');
    const manifest = JSON.parse(await readFile(new URL('../../artefacts/manifest.json', import.meta.url), 'utf8')) as {
      artefacts: { url: string }[];
    };
    expect(manifest.artefacts.length).toBeGreaterThanOrEqual(30);
    for (const { url } of manifest.artefacts) {
      expect(await findBundledArtefact(url)).toBeDefined();
    }
  });
});

describe('bundle integrity', () => {
  it('uses the producer serialisation for integer-like keys so checker ordering cannot drift', () => {
    expect(JSON.stringify(canonicalise({ '2': 'two', '10': 'ten' }))).toBe('{"2":"two","10":"ten"}');
  });

  it('records the pinned spec commit as the source of every 0.8.0 artefact', async () => {
    // Protects: the shipped manifest says which upstream commit the v1 copies came from,
    // so a copy refreshed from a moving branch would show here.
    const { readFile } = await import('node:fs/promises');
    const manifest = JSON.parse(await readFile(new URL('../../artefacts/manifest.json', import.meta.url), 'utf8')) as {
      artefacts: { file: string; source: string }[];
    };
    const v080 = manifest.artefacts.filter(({ file }) => file.includes('/0.8.0/'));
    expect(v080).toHaveLength(8);
    for (const { source } of v080) expect(source).toMatch(/\?ref=4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300$/);
  });

  it('serves every artefact with the content hash the manifest records', async () => {
    const { readFile } = await import('node:fs/promises');
    const { createHash } = await import('node:crypto');
    const manifest = JSON.parse(await readFile(new URL('../../artefacts/manifest.json', import.meta.url), 'utf8')) as {
      artefacts: { url: string; sha256: string }[];
    };
    for (const { url, sha256 } of manifest.artefacts) {
      const served = await findBundledArtefact(url);
      expect(served).toBeDefined();
      expect(
        createHash('sha256')
          .update(JSON.stringify(canonicalise(served)))
          .digest('hex'),
      ).toBe(sha256);
    }
  });
});
