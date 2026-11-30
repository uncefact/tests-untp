// Subpath import and relative paths: this module is copied into the Docker
// image for the details backfill, where no tsconfig.json resolves aliases
// and the package barrel does not load under the CJS loader.
// The seed imports the same `@uncefact/untp-utils/artefacts` subpath and runs under the same loader.
import { listRegisteredVersions } from '@uncefact/untp-ri-services/data-model-bridges';
import { buildUntpArtefactUrls, isV070OrAbove } from '@uncefact/untp-utils/artefacts';

/**
 * The versions the path-segment rule still reads, because stored credentials in them rely on it.
 * Later versions are named by their declared address only, so a tenant extension path with a newer number names nothing.
 */
const PATH_SEGMENT_VERSIONS: readonly string[] = ['0.6.0', '0.6.1', '0.7.0'];

/**
 * The registered data-model versions of `credentialType` that the
 * credential's `@context` names. Shared by the details backfill (#953) and
 * external registration (#955), which both have to pick a bridge for a
 * credential that arrived without a declared version.
 *
 * The rule, in order:
 *
 * 1. A context URL equal to one of a registered version's declared core
 *    context addresses ({@link declaredContextAddresses}), with one trailing
 *    slash ignored on both sides, names that version. When any registered
 *    version is named this way, exactly those versions are returned, in
 *    registry order.
 * 2. Otherwise a version among 0.6.0, 0.6.1 and 0.7.0 matches when it appears
 *    as a complete path segment of a context URL, so `0.6.0` never matches a
 *    `0.6.1` context. Versions registered after 0.7.0 are recognised by their
 *    declared address only.
 *
 * So a 0.6.1 passport in either spelling that also lists the 0.8.0 address
 * names two versions, and a v1 passport whose tenant extension context sits
 * under a `/0.7.0/` path resolves to 0.8.0. An empty result is a bridge
 * error, and so is a result of two or more versions, which is ambiguous:
 * registration records the details as failed with a bridge error and the
 * backfill marks the row the same way, so neither consumer chooses a version.
 */
export function versionsMatchingContext(credentialType: string, context: unknown): string[] {
  const urls = contextUrls(context);
  const registered = listRegisteredVersions(credentialType);
  const declared = registered.filter((version) =>
    declaredContextAddresses(credentialType, version).some((address) =>
      urls.some((url) => equalIgnoringOneTrailingSlash(url, address)),
    ),
  );
  if (declared.length > 0) {
    return declared;
  }
  return registered.filter(
    (version) => PATH_SEGMENT_VERSIONS.includes(version) && urls.some((url) => urlPathHasVersion(url, version)),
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

function contextUrls(context: unknown): string[] {
  if (typeof context === 'string') {
    return [context];
  }
  if (Array.isArray(context)) {
    return context.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

/** A version matches when it appears as a complete path segment, so `0.6.0` does not match a `0.6.1` context URL. */
function urlPathHasVersion(url: string, version: string): boolean {
  try {
    return new URL(url).pathname.split('/').includes(version);
  } catch {
    return false;
  }
}
