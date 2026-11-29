// Subpath import and relative paths: this module is copied into the Docker
// image for the details backfill, where no tsconfig.json resolves aliases
// and the package barrel does not load under the CJS loader.
// The seed imports the same untp-utils subpath and runs under the same loader.
import { listRegisteredVersions } from '@uncefact/untp-ri-services/data-model-bridges';
import { buildUntpArtefactUrls } from '@uncefact/untp-utils/artefacts';
// Loads only the address helpers; the artefact bundle behind this subpath loads on first lookup, not at import.
import { normaliseArtefactUrl } from '@uncefact/untp-utils/bundled-artefacts';

/**
 * The versions the path-segment rule still reads, because stored credentials in them rely on it.
 * Later versions are named by canonical address only, so a tenant extension path with a newer number names nothing.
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
 * 1. A context URL names a registered version when it equals that version's
 *    canonical core context address
 *    (`buildUntpArtefactUrls(type, version).contextUrl`) after both pass
 *    through `normaliseArtefactUrl`. That ignores the host's letter case, a
 *    fragment and any trailing slashes, and keeps a query string, so an
 *    address with a query is not a canonical address. A string that is not
 *    a URL is compared with its trailing slashes removed. When any registered
 *    version is named this way, exactly those versions are returned.
 * 2. Otherwise a version among 0.6.0, 0.6.1 and 0.7.0 matches when it appears
 *    as a complete path segment of a context URL, so `0.6.0` never matches a
 *    `0.6.1` context. Versions registered after 0.7.0 are recognised by their
 *    canonical address only.
 *
 * So a v0.7.0 or 0.6.1 passport that also lists a tenant extension context
 * under a `/0.8.0/` path resolves to its own version, and that extension on
 * its own names nothing. Two or more versions in the result are recorded as
 * ambiguous by the callers.
 */
export function versionsMatchingContext(credentialType: string, context: unknown): string[] {
  const urls = contextUrls(context);
  const registered = listRegisteredVersions(credentialType);
  const named = registered.filter((version) =>
    urls.some((url) => isCanonicalContextAddress(url, credentialType, version)),
  );
  if (named.length > 0) {
    return named;
  }
  return registered.filter(
    (version) => PATH_SEGMENT_VERSIONS.includes(version) && urls.some((url) => urlPathHasVersion(url, version)),
  );
}

/** Whether `url` is the canonical core context address of `version` under `normaliseArtefactUrl`'s rule. */
function isCanonicalContextAddress(url: string, credentialType: string, version: string): boolean {
  const canonical = buildUntpArtefactUrls(credentialType, version).contextUrl;
  return normaliseArtefactUrl(url) === normaliseArtefactUrl(canonical);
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
