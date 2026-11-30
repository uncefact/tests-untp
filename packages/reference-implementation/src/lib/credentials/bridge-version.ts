// Subpath import and relative paths: this module is copied into the Docker
// image for the details backfill, where no tsconfig.json resolves aliases
// and the package barrel does not load under the CJS loader.
// The seed imports the same `@uncefact/untp-utils/artefacts` subpath and runs under the same loader.
import { listRegisteredVersions } from '@uncefact/untp-ri-services/data-model-bridges';
import { buildUntpArtefactUrls, isV070OrAbove } from '@uncefact/untp-utils/artefacts';

/**
 * The registered data-model version of `credentialType` that the
 * credential's `@context` names, or `undefined` when it names none. Shared by
 * the details backfill (#953) and external registration (#955), which both
 * have to pick a bridge for a credential that arrived without a declared
 * version.
 *
 * Every UNTP schema fixes the core context as the second `@context` entry, so
 * only that entry is read. It names a version when it equals one of that
 * version's declared core context addresses
 * ({@link declaredContextAddresses}), with one trailing slash ignored on both
 * sides. Entries at other positions, such as a tenant extension context or a
 * second core context listed later, are never read.
 *
 * A `@context` that is not an array, has fewer than two entries, or whose
 * second entry is not a string names no version. The declared addresses of
 * distinct versions differ, so at most one version matches. No version is a
 * bridge error: registration records the details as failed with a bridge
 * error and the backfill marks the row the same way, so neither consumer
 * chooses a version.
 */
export function versionFromContext(credentialType: string, context: unknown): string | undefined {
  if (!Array.isArray(context) || typeof context[1] !== 'string') {
    return undefined;
  }
  const core: string = context[1];
  return listRegisteredVersions(credentialType).find((version) =>
    declaredContextAddresses(credentialType, version).some((address) => equalIgnoringOneTrailingSlash(core, address)),
  );
}

/**
 * The core context addresses that name `version` for a credential of
 * `credentialType`. From 0.7.0 there is one: the unified context that the
 * version's UNTP schema fixes as the second `@context` entry, which is also
 * what `buildUntpArtefactUrls` returns. For 0.6.0 and 0.6.1 there are two,
 * because a 0.6.x credential can carry either spelling:
 *
 * - the per-type address the version's schema fixes as the second `@context`
 *   entry, for example `https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/`;
 * - the same address with `context/` added, which `buildUntpArtefactUrls`
 *   returns. The Reference Implementation's seeded 0.6.x data models record
 *   it as their context address, so a caller that builds a payload from the
 *   data model uses this one.
 */
export function declaredContextAddresses(credentialType: string, version: string): string[] {
  const { contextUrl } = buildUntpArtefactUrls(credentialType, version);
  return isV070OrAbove(version) ? [contextUrl] : [contextUrl.replace(/context\/$/, ''), contextUrl];
}

function equalIgnoringOneTrailingSlash(a: string, b: string): boolean {
  return a.replace(/\/$/, '') === b.replace(/\/$/, '');
}
