import { asNonEmptyString } from '@uncefact/untp-utils/common';
import type { CredentialSubject, ExtractedRefs } from '../../../../types.js';

// ── Internal types ─────────────────────────────────────────────────────────────

type Registration = {
  registeredId?: unknown;
  register?: { registerType?: unknown };
};

// ── Public extractor ──────────────────────────────────────────────────────────

/**
 * Reads one reference per registration of a v1 (0.8.0) RecognizedEntity, in
 * the order the registrations appear.
 *
 * The register type picks the list, as in v0.7.0: `business` is an
 * organisation, `facility` and `land` are facilities, and `product` is a
 * product. Any other type (`accreditation`, `asset`, `membership`,
 * `trademark`, or none) yields no reference, and so does a registration whose
 * `registeredId` is not a non-empty string. See the RegisteredIdentity and
 * Register definitions in
 * https://untp.unece.org/artefacts/schema/v0.8.0/dia/DigitalIdentityAnchor.json
 */
export function extractDiaV080Refs(subject: CredentialSubject): ExtractedRefs {
  const refs: ExtractedRefs = { organisations: [], facilities: [], products: [] };
  if (!subject || typeof subject !== 'object') return refs;

  const registrations = (subject as { registration?: unknown }).registration;
  if (!Array.isArray(registrations)) return refs;

  for (const registration of registrations as (Registration | null | undefined)[]) {
    const id = asNonEmptyString(registration?.registeredId);
    if (!id) continue;

    const registerType = registration?.register?.registerType;
    if (registerType === 'business') refs.organisations.push({ id });
    else if (registerType === 'facility' || registerType === 'land') refs.facilities.push({ id });
    else if (registerType === 'product') refs.products.push({ id });
  }

  return refs;
}
