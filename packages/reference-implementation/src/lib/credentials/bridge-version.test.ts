import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listRegisteredVersions } from '@uncefact/untp-ri-services/data-model-bridges';
import { buildUntpArtefactUrls } from '@uncefact/untp-utils/artefacts';
import { CoreCredentialType } from '@/lib/prisma/generated';
import { bridgeNameOf } from '@/lib/library/core-credential-type';
import { declaredContextAddresses, versionFromContext } from './bridge-version';

// Runs against the real bridge registry and the real artefact addresses, so a
// registered version whose declared context address changes shows up here.
const VC_CONTEXT = 'https://www.w3.org/ns/credentials/v2';
const DECLARED_061 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/';
// The spelling the Reference Implementation's seeded 0.6.1 data model records as its context address.
const SEEDED_061 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/context/';
const UNIFIED_070 = 'https://vocabulary.uncefact.org/untp/0.7.0/context/';
const UNIFIED_070_NO_SLASH = 'https://vocabulary.uncefact.org/untp/0.7.0/context';
const UNIFIED_080 = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';

const UNTP_UTILS = join(__dirname, '../../../../untp-utils');
const SERVICES = join(__dirname, '../../../../services');

/**
 * Where each registered passport version's second @context entry is fixed:
 * the bundled schema where the bundle carries one, otherwise the bridge's own
 * fixture passport.
 */
const PASSPORT_CONTEXT_SOURCES: Record<string, () => unknown> = {
  '0.6.0': () => schemaContextConst('0.6.0'),
  '0.6.1': () => schemaContextConst('0.6.1'),
  '0.7.0': () => schemaContextConst('0.7.0'),
  // The bundle on this branch carries no 0.8.0 schema.
  '0.8.0': () =>
    readJson(
      join(
        SERVICES,
        'src/data-model-bridges/data-models/dpp/versions/v080/__fixtures__/DigitalProductPassport_instance.json',
      ),
    )['@context'][1],
};

function readJson(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function schemaContextConst(version: string): unknown {
  return readJson(join(UNTP_UTILS, `artefacts/schema/untp/${version}/dpp.json`)).properties['@context'].prefixItems[1]
    .const;
}

describe('declaredContextAddresses', () => {
  // Registration and the details backfill pick a passport's bridge by these
  // addresses first. Fails if they stop being the exact addresses real
  // passports carry, which would let a passport that names one version be
  // read as another and store the wrong product.
  it('has an anchor for every registered passport version', () => {
    expect(Object.keys(PASSPORT_CONTEXT_SOURCES)).toEqual(listRegisteredVersions('DigitalProductPassport'));
  });

  it.each(Object.keys(PASSPORT_CONTEXT_SOURCES))(
    'starts with the address the %s passport fixes at @context[1]',
    (version) => {
      expect(declaredContextAddresses('DigitalProductPassport', version)[0]).toBe(PASSPORT_CONTEXT_SOURCES[version]());
    },
  );

  it.each(['0.6.0', '0.6.1'])(
    'adds, for %s, the address the seeded data model carries, which buildUntpArtefactUrls builds',
    (version) => {
      expect(declaredContextAddresses('DigitalProductPassport', version)).toEqual([
        PASSPORT_CONTEXT_SOURCES[version](),
        buildUntpArtefactUrls('DigitalProductPassport', version).contextUrl,
      ]);
    },
  );

  it.each(['0.7.0', '0.8.0'])('has the one unified address for %s', (version) => {
    expect(declaredContextAddresses('DigitalProductPassport', version)).toEqual([PASSPORT_CONTEXT_SOURCES[version]()]);
  });
});

// The bridge names registration and the backfill pass in, one per core credential type.
const CORE_TYPES = Object.values(CoreCredentialType).map(bridgeNameOf);
// A tenant context whose path carries a version number, for the given version.
const foreign = (version: string) => `https://acme.example/untp/${version}/context/`;
const UNVERSIONED_EXTENSION = 'https://acme.example/ext/context.jsonld';

describe('versionFromContext', () => {
  // Fails if a core type the callers pass in has no registered bridge, which
  // would leave that type out of the matrix below.
  it.each(CORE_TYPES)('has registered versions for %s', (type) => {
    expect(listRegisteredVersions(type).length).toBeGreaterThan(0);
  });

  // Registration and the details backfill save the version this returns as
  // the credential's coreDataModelVersion and read the credential with that
  // version's bridge, or record a bridge error when it returns nothing. Each
  // cell is one type, version and declared spelling, placed at @context[1] or
  // @context[2], with or without a tenant context whose path carries the same
  // version number. Fails if the version is read from any entry other than
  // @context[1], or if a declared spelling stops naming its version there.
  const cells = CORE_TYPES.flatMap((type) =>
    listRegisteredVersions(type).flatMap((version) =>
      declaredContextAddresses(type, version).flatMap((address) =>
        [false, true].flatMap((withForeign) => [
          {
            type,
            version,
            address,
            position: 1,
            withForeign,
            context: withForeign ? [VC_CONTEXT, address, foreign(version)] : [VC_CONTEXT, address],
            expected: version as string | undefined,
          },
          {
            type,
            version,
            address,
            position: 2,
            withForeign,
            context: [VC_CONTEXT, withForeign ? foreign(version) : UNVERSIONED_EXTENSION, address],
            expected: undefined as string | undefined,
          },
        ]),
      ),
    ),
  );

  // Anchored on each bridge's own published sample, which the registry does
  // not supply, so a 0.8.0 registration that is missing or filed under
  // another version fails here.
  it.each([
    [
      'DigitalFacilityRecord',
      'src/data-model-bridges/data-models/dfr/versions/v080/__fixtures__/DigitalFacilityRecord_battery_instance.json',
    ],
    [
      'DigitalConformityCredential',
      'src/data-model-bridges/data-models/dcc/versions/v080/__fixtures__/ConformityCredential_instance.json',
    ],
    [
      'DigitalIdentityAnchor',
      'src/data-model-bridges/data-models/dia/versions/v080/__fixtures__/DigitalIdentityAnchor_instance.json',
    ],
  ])('reads the published %s sample as 0.8.0 from its second @context entry', (type, fixture) => {
    expect(versionFromContext(type, readJson(join(SERVICES, fixture))['@context'])).toBe('0.8.0');
  });

  it('has one cell per type, version, spelling, position and foreign context', () => {
    // 5 types; 29 declared spellings across them; 2 positions; with and without a foreign context.
    expect(cells).toHaveLength(116);
  });

  it.each(cells)(
    '$type $version at @context[$position] ($address), foreign context: $withForeign',
    ({ type, context, expected }) => {
      expect(versionFromContext(type, context)).toBe(expected);
    },
  );

  // Each row is a passport @context and the version registration and the
  // backfill read it as. Fails if any entry other than @context[1] is read, if
  // the path of a context URL names a version, or if a non-array @context is
  // accepted.
  it.each(
    [
      [
        'the 0.8.0 context at [1] with a foreign /0.7.0/ context after it',
        [VC_CONTEXT, UNIFIED_080, 'https://acme.example/ext/0.7.0/ctx'],
        '0.8.0',
      ],
      [
        'the 0.6.1 per-type address at [1] with the 0.8.0 context after it',
        [VC_CONTEXT, DECLARED_061, UNIFIED_080],
        '0.6.1',
      ],
      [
        'a foreign /0.7.0/ context at [1] with the 0.7.0 context after it',
        [VC_CONTEXT, 'https://acme.example/ext/0.7.0/ctx', UNIFIED_070],
        undefined,
      ],
      [
        'a context at [1] with 0.7.0 in its path that is not a declared address',
        [VC_CONTEXT, 'https://acme.example/untp/0.7.0/ctx'],
        undefined,
      ],
      ['the 0.6.1 address with context/ added at [1]', [VC_CONTEXT, SEEDED_061], '0.6.1'],
      ['the 0.7.0 context without its trailing slash at [1]', [VC_CONTEXT, UNIFIED_070_NO_SLASH], '0.7.0'],
      ['the 0.7.0 context as a string rather than an array', UNIFIED_070, undefined],
      ['the 0.7.0 context as the only entry', [UNIFIED_070], undefined],
      [
        'an object at [1] with the 0.7.0 context after it',
        [VC_CONTEXT, { '@vocab': 'https://acme.example/vocab#' }, UNIFIED_070],
        undefined,
      ],
    ].map(([label, context, expected]) => ({ label, context, expected })),
  )('reads $label as $expected', ({ context, expected }) => {
    expect(versionFromContext('DigitalProductPassport', context)).toBe(expected);
  });

  // Only one trailing slash is forgiven. Fails if the comparison widens to
  // spellings the schema refuses at @context[1].
  it.each([
    ['an upper-case host', 'https://VOCABULARY.uncefact.org/untp/0.8.0/context/'],
    ['a fragment', `${UNIFIED_080}#dpp`],
    ['a query string', `${UNIFIED_080}?v=1`],
    ['two trailing slashes', `${UNIFIED_080}/`],
    ['an entry that is not a URL', 'not a url'],
  ])('names no version for the 0.8.0 context with %s', (_label, entry) => {
    expect(versionFromContext('DigitalProductPassport', [VC_CONTEXT, entry])).toBeUndefined();
  });

  it('names no version for a type with no bridges', () => {
    expect(versionFromContext('UnknownType', [VC_CONTEXT, UNIFIED_080])).toBeUndefined();
  });

  it('names no version for a missing @context', () => {
    expect(versionFromContext('DigitalProductPassport', undefined)).toBeUndefined();
  });
});
