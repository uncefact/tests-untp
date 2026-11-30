import { buildSpecificationPageUrl } from '@uncefact/untp-utils/artefacts';

interface CoreSeedWebsiteEntry {
  credentialType: string;
  version: string;
  websiteUrl?: string | null;
}

/**
 * The specification page address stored on a core-seeded data model row.
 *
 * An entry without `websiteUrl` gets the address `buildSpecificationPageUrl`
 * computes for its type and version. An entry that sets `websiteUrl` is stored
 * as given, `null` included, for a version whose page does not sit at the
 * computed address.
 *
 * @throws {Error} When `websiteUrl` is absent and `credentialType` is not a
 * recognised UNTP artefact type.
 */
export function resolveCoreSeedWebsiteUrl(entry: CoreSeedWebsiteEntry): string | null {
  if (entry.websiteUrl !== undefined) {
    return entry.websiteUrl;
  }
  return buildSpecificationPageUrl(entry.credentialType, entry.version);
}
