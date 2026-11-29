import {
  bundledContext,
  bundledLinkSetSchema,
  bundledSchema,
  bundledUntpVersions,
  bundledVcdmContext,
  bundledVcdmSchema,
  findBundledArtefact,
  loadBundledArtefacts,
} from './public.js';
import { buildUntpArtefactUrls, UNTP_SHORT_CREDENTIAL_TYPES } from '../artefacts/urls.js';

describe('bundled-artefacts public entry', () => {
  it('exposes every bundled artefact keyed by its published URL', async () => {
    const all = await loadBundledArtefacts();
    expect(all.size).toBeGreaterThanOrEqual(30);
    expect(all.has('https://www.w3.org/ns/credentials/v2')).toBe(true);
    expect(all.has('https://untp.unece.org/artefacts/schema/v0.7.0/idr/LinksetSchema.json')).toBe(true);
  });

  it('lets a consumer read a schema without the network', async () => {
    const linkset = (await findBundledArtefact(
      'https://untp.unece.org/artefacts/schema/v0.7.0/idr/LinksetSchema.json',
    )) as { title?: string };
    expect(linkset.title).toMatch(/linkset/i);
  });

  it('lists the UNTP versions it carries', async () => {
    expect(await bundledUntpVersions()).toEqual(['0.6.0', '0.6.1', '0.7.0', '0.8.0']);
  });

  it('returns a schema and context by credential type and version', async () => {
    const legacy = await bundledSchema('DigitalProductPassport', '0.6.0');
    expect(JSON.stringify(legacy)).toContain('DigitalProductPassport');
    const legacyContext = (await bundledContext('DigitalProductPassport', '0.6.0')) as Record<string, unknown>;
    expect(Object.keys(legacyContext)).toContain('@context');
    const unified = await bundledContext('DigitalConformityCredential', '0.7.0');
    expect(unified).toEqual(await bundledContext('DigitalProductPassport', '0.7.0'));
    expect(await bundledSchema('DigitalProductPassport', '9.9.9')).toBeUndefined();
  });

  it('keys the 0.8.0 context at the address the 0.8.0 schema makes every credential declare', async () => {
    // Protects: a v1 passport whose context host fails gets the bundled context.
    // The schema fixes @context[1], so a bundle keyed at any other address would never be found.
    const schema = (await bundledSchema('DigitalProductPassport', '0.8.0')) as {
      properties: { '@context': { prefixItems: { const: string }[] } };
    };
    const declared = schema.properties['@context'].prefixItems[1].const;
    expect(declared).toBe(buildUntpArtefactUrls('DigitalProductPassport', '0.8.0').contextUrl);
    // RecognizedEntityCredential is defined by the 0.8.0 context and not by 0.7.0,
    // so this fails if the 0.7.0 context were served for the 0.8.0 address.
    const context = (await bundledContext('DigitalProductPassport', '0.8.0')) as {
      '@context': Record<string, unknown>;
    };
    expect(context['@context']).toHaveProperty('RecognizedEntityCredential');
  });

  it.each(Object.keys(UNTP_SHORT_CREDENTIAL_TYPES))(
    'carries the 0.8.0 %s schema, and that schema requires its own type',
    async (type) => {
      // Protects: every v1 credential type validates offline against its own
      // schema, not a missing entry or another type's schema.
      const schema = (await bundledSchema(type, '0.8.0')) as {
        properties: { type: { allOf: { contains: { const: string } }[] } };
      };
      expect(schema).toBeDefined();
      expect(schema.properties.type.allOf.map((rule) => rule.contains.const)).toContain(type);
    },
  );

  it('rejects an unknown credential type the way the URL builder does', async () => {
    await expect(bundledSchema('NotAType', '0.7.0')).rejects.toThrow(/Unknown UNTP artefact type/);
  });

  it('throws when a bundled ConformityScheme schema is requested before UNTP 0.7.0', async () => {
    await expect(bundledSchema('ConformityScheme', '0.6.0')).rejects.toThrow(
      'ConformityScheme has no artefacts for versions before UNTP 0.7.0 and "0.6.0" is not a UNTP 0.7.0 or later version.',
    );
  });

  it('throws when a bundled ConformityScheme context is requested before UNTP 0.7.0', async () => {
    await expect(bundledContext('ConformityScheme', '0.6.0')).rejects.toThrow(
      'ConformityScheme has no artefacts for versions before UNTP 0.7.0 and "0.6.0" is not a UNTP 0.7.0 or later version.',
    );
  });

  it('returns the link set schema and the VCDM pair by version', async () => {
    expect(await bundledLinkSetSchema('0.7.0')).toBeDefined();
    expect(await bundledLinkSetSchema('0.6.0')).toBeUndefined();
    expect(Object.keys((await bundledVcdmContext('2')) as object)).toContain('@context');
    expect(await bundledVcdmSchema('2')).toBeDefined();
  });
});
