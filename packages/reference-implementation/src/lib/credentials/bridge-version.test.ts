import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listRegisteredVersions } from '@uncefact/untp-ri-services/data-model-bridges';
import { buildUntpArtefactUrls } from '@uncefact/untp-utils/artefacts';
import { declaredContextAddresses, versionsMatchingContext } from './bridge-version';

// Runs against the real bridge registry and the real artefact addresses, so a
// registered version whose declared context address changes shows up here.
const VC_CONTEXT = 'https://www.w3.org/ns/credentials/v2';
const DECLARED_060 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.0/';
const DECLARED_061 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/';
// The spelling the Reference Implementation's seeded 0.6.1 data model puts into the credentials it issues.
const SEEDED_061 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/context/';
const UNIFIED_070 = 'https://vocabulary.uncefact.org/untp/0.7.0/context/';
const UNIFIED_070_NO_SLASH = 'https://vocabulary.uncefact.org/untp/0.7.0/context';
const UNIFIED_080 = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';
const OTHER_HOST_070 = 'https://example.org/untp/0.7.0/context/';
const extension = (version: string) => `https://example.com/tenant/${version}/ext.jsonld`;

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

describe('versionsMatchingContext', () => {
  // Each row is one passport @context after the credentials v2 context.
  // Registration and the details backfill extract a single result at that
  // version, and record an empty or a multi-version result as a bridge error,
  // so every row protects whether a stored or newly registered passport
  // extracts, and at which version.
  it.each([
    // A 0.6.1 passport resolves by either declared spelling. Fails if either
    // stops reaching the 0.6.1 bridge.
    ['a 0.6.1 passport, declared address alone', [DECLARED_061], ['0.6.1']],
    ['a 0.6.1 passport using the /context/ spelling alone', [SEEDED_061], ['0.6.1']],

    // Two declared core addresses are ambiguous and refused. Fails if one is
    // preferred: the 0.6.1 passport with the 0.8.0 address appended would be
    // read by the 0.8.0 bridge and store the wrapper id with no product name.
    ['a 0.6.1 passport with the 0.8.0 address appended', [DECLARED_061, UNIFIED_080], ['0.6.1', '0.8.0']],
    ['a 0.6.1 passport with the 0.7.0 address appended', [DECLARED_061, UNIFIED_070], ['0.6.1', '0.7.0']],
    ['the declared 0.6.0 and 0.6.1 addresses together', [DECLARED_060, DECLARED_061], ['0.6.0', '0.6.1']],
    ['the 0.7.0 and 0.8.0 addresses together', [UNIFIED_070, UNIFIED_080], ['0.7.0', '0.8.0']],
    // The /context/ spelling is a declared address too. Fails if it falls back
    // to the path-segment rule, where any declared address outranks it.
    ['the /context/ 0.6.1 spelling with the 0.8.0 address', [SEEDED_061, UNIFIED_080], ['0.6.1', '0.8.0']],
    ['the /context/ 0.6.1 spelling with the 0.7.0 address', [SEEDED_061, UNIFIED_070], ['0.6.1', '0.7.0']],
    ['the /context/ 0.6.1 spelling with the declared 0.6.0 address', [SEEDED_061, DECLARED_060], ['0.6.0', '0.6.1']],

    // A v1 passport resolves by its declared address, and a tenant extension
    // whose path carries an older number does not compete with it. Fails if
    // the path-segment rule can veto a declared address.
    ['a plain v1 passport', [UNIFIED_080], ['0.8.0']],
    ['a v1 passport with an extension under /0.7.0/', [UNIFIED_080, extension('0.7.0')], ['0.8.0']],
    ['a v1 passport with an extension under /0.6.1/', [UNIFIED_080, extension('0.6.1')], ['0.8.0']],
    ['a v1 passport whose address lacks its trailing slash', [UNIFIED_080.replace(/\/$/, '')], ['0.8.0']],
    // Only one trailing slash is forgiven. Fails if the comparison widens to
    // spellings the 0.8.0 schema refuses at @context[1].
    ['a v1 passport address with an upper-case host', ['https://VOCABULARY.uncefact.org/untp/0.8.0/context/'], []],
    ['a v1 passport address with a fragment', [`${UNIFIED_080}#dpp`], []],
    ['a v1 passport address with a query string', [`${UNIFIED_080}?v=1`], []],

    // A 0.7.0 passport keeps its version beside an extension under any path.
    // Fails if versions after 0.7.0 join the path-segment rule, or if a
    // declared address stops deciding.
    ['a 0.7.0 passport with an extension under /0.8.0/', [UNIFIED_070, extension('0.8.0')], ['0.7.0']],
    ['a 0.7.0 passport with an extension under /0.6.1/', [UNIFIED_070, extension('0.6.1')], ['0.7.0']],
    [
      'the 0.7.0 address without its trailing slash with the declared 0.6.0 address',
      [UNIFIED_070_NO_SLASH, DECLARED_060],
      ['0.6.0', '0.7.0'],
    ],

    // Without a declared address the path-segment rule applies to 0.6.0,
    // 0.6.1 and 0.7.0 only. Fails if it is removed, which would stop stored
    // credentials on other hosts extracting, or if a declared address stops
    // outranking it.
    ['an extension under /0.8.0/ alone', [extension('0.8.0')], []],
    ['another host with /0.7.0/ in its path alone', [OTHER_HOST_070], ['0.7.0']],
    ['another host with /0.7.0/ beside the declared 0.6.0 address', [OTHER_HOST_070, DECLARED_060], ['0.6.0']],
  ])('resolves %s', (_label, contexts, expected) => {
    expect(versionsMatchingContext('DigitalProductPassport', [VC_CONTEXT, ...contexts])).toEqual(expected);
  });

  it('does not match a version that is only a prefix of a path segment', () => {
    expect(
      versionsMatchingContext('DigitalProductPassport', ['https://test.uncefact.org/vocabulary/untp/dpp/0.6.10/']),
    ).toEqual([]);
  });

  it('accepts a single context string', () => {
    expect(versionsMatchingContext('DigitalProductPassport', UNIFIED_080)).toEqual(['0.8.0']);
  });

  it('matches nothing for a context that is not a list of URLs, or a type with no bridges', () => {
    expect(versionsMatchingContext('DigitalProductPassport', { '@vocab': UNIFIED_080 })).toEqual([]);
    expect(versionsMatchingContext('DigitalProductPassport', ['not a url'])).toEqual([]);
    expect(versionsMatchingContext('UnknownType', [UNIFIED_080])).toEqual([]);
  });
});
