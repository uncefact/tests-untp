/**
 * UNTP spec version predicates.
 *
 * The v0.7.0 boundary is significant because v0.7.0 relocated the published
 * artefacts (see `./urls.ts`): schema origin, context unification, and the
 * introduction of the Conformity Vocabulary Catalogue.
 */

/** Returns true when the version string's major and minor are at least the given pair. */
function isAtLeast(version: string, minMajor: number, minMinor: number): boolean {
  const match = version.match(/^(\d+)\.(\d+)/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > minMajor || (major === minMajor && minor >= minMinor);
}

/** Returns true when the given UNTP version string is v0.7.0 or newer. */
export function isV070OrAbove(version: string): boolean {
  return isAtLeast(version, 0, 7);
}

/**
 * Returns true when the given UNTP version string is v0.8.0 or newer.
 *
 * The v0.8.0 boundary is where the credential schemas type
 * `BitstringStatusListEntry.statusListIndex` as a string of digits, as the W3C
 * Bitstring Status List Recommendation requires. The v0.7.0 schemas type it as
 * an integer.
 */
export function isV080OrAbove(version: string): boolean {
  return isAtLeast(version, 0, 8);
}
