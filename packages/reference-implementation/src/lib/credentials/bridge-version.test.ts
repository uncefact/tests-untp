import { versionsMatchingContext } from './bridge-version';

// Runs against the real bridge registry and the real artefact addresses, so a
// registered version whose canonical context address changes shows up here.
const VC_CONTEXT = 'https://www.w3.org/ns/credentials/v2';
const CANONICAL_061 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/context/';
const LEGACY_061 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/';
const LEGACY_060 = 'https://test.uncefact.org/vocabulary/untp/dpp/0.6.0/';
const CANONICAL_070 = 'https://vocabulary.uncefact.org/untp/0.7.0/context/';
const CANONICAL_070_NO_SLASH = 'https://vocabulary.uncefact.org/untp/0.7.0/context';
const CANONICAL_080 = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';
const CANONICAL_080_NO_SLASH = 'https://vocabulary.uncefact.org/untp/0.8.0/context';
const CANONICAL_080_UPPER_HOST = 'https://VOCABULARY.uncefact.org/untp/0.8.0/context/';
const CANONICAL_080_FRAGMENT = 'https://vocabulary.uncefact.org/untp/0.8.0/context/#dpp';
const CANONICAL_080_QUERY = 'https://vocabulary.uncefact.org/untp/0.8.0/context/?v=1';
const OTHER_HOST_070 = 'https://example.org/untp/0.7.0/context/';
const EXTENSION_080 = 'https://example.com/tenant/0.8.0/ext.jsonld';

describe('versionsMatchingContext', () => {
  // Each row is one passport @context. Registration and the details backfill
  // extract a single result at that version, and record an empty or a
  // multi-version result as a bridge error, so every row protects whether a
  // stored or newly registered passport extracts, and at which version.
  it.each([
    // A tenant extension under a /0.8.0/ path names nothing. Fails if versions
    // registered after 0.7.0 join the path-segment rule: a passport that
    // resolved before 0.8.0 was registered would turn ambiguous, or an
    // extension alone would start resolving to 0.8.0.
    ['an extension under /0.8.0/ alone', [EXTENSION_080], []],
    ['legacy 0.6.1 with an extension under /0.8.0/', [LEGACY_061, EXTENSION_080], ['0.6.1']],
    ['canonical 0.7.0 with an extension under /0.8.0/', [CANONICAL_070, EXTENSION_080], ['0.7.0']],
    ['another host with /0.7.0/ with an extension under /0.8.0/', [OTHER_HOST_070, EXTENSION_080], ['0.7.0']],

    // Older versions keep the path-segment rule. Fails if it is removed or
    // narrowed, which would stop stored 0.6.x and 0.7.0 passports extracting.
    ['another host with /0.7.0/ alone', [OTHER_HOST_070], ['0.7.0']],
    ['legacy 0.6.0 alone', [LEGACY_060], ['0.6.0']],

    // A canonical address decides. Fails if a trailing slash difference, or a
    // segment match elsewhere in the list, overrides the version the
    // credential names.
    ['canonical 0.7.0 without its trailing slash with legacy 0.6.0', [CANONICAL_070_NO_SLASH, LEGACY_060], ['0.7.0']],
    ['canonical 0.7.0 with legacy 0.6.1', [CANONICAL_070, LEGACY_061], ['0.7.0']],
    ['canonical 0.8.0 alone', [CANONICAL_080], ['0.8.0']],
    ['canonical 0.8.0 without its trailing slash alone', [CANONICAL_080_NO_SLASH], ['0.8.0']],
    // The address comparison follows normaliseArtefactUrl. Fails if the
    // comparison stops ignoring host case or a fragment, or starts dropping a
    // query string, which the helper keeps.
    ['canonical 0.8.0 with an upper-case host', [CANONICAL_080_UPPER_HOST], ['0.8.0']],
    ['canonical 0.8.0 with a fragment', [CANONICAL_080_FRAGMENT], ['0.8.0']],
    ['canonical 0.8.0 with a query string to nothing, because the query is kept', [CANONICAL_080_QUERY], []],

    // Two canonical addresses are ambiguous. Fails if one is preferred, which
    // would pick a version for a credential that names two.
    ['canonical 0.6.1 with canonical 0.7.0 (ambiguous)', [CANONICAL_061, CANONICAL_070], ['0.6.1', '0.7.0']],
  ])('resolves %s', (_label, contexts, expected) => {
    expect(versionsMatchingContext('DigitalProductPassport', [VC_CONTEXT, ...contexts])).toEqual(expected);
  });

  it('does not match a version that is only a prefix of a path segment', () => {
    expect(
      versionsMatchingContext('DigitalProductPassport', ['https://test.uncefact.org/vocabulary/untp/dpp/0.6.10/']),
    ).toEqual([]);
  });

  it('accepts a single context string', () => {
    expect(versionsMatchingContext('DigitalProductPassport', CANONICAL_080)).toEqual(['0.8.0']);
  });

  it('matches nothing for a context that is not a list of URLs, or a type with no bridges', () => {
    expect(versionsMatchingContext('DigitalProductPassport', { '@vocab': CANONICAL_080 })).toEqual([]);
    expect(versionsMatchingContext('DigitalProductPassport', ['not a url'])).toEqual([]);
    expect(versionsMatchingContext('UnknownType', [CANONICAL_080])).toEqual([]);
  });
});
