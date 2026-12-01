// UNTP v1 (published upstream as 0.8.0) keeps at the same paths the Digital
// Conformity Credential fields the v0.7.0 extractor reads from the published
// sample: the subject is a ConformityAttestation with
// `issuedToParty.registeredId`, `conformityAssessment[].assessmentCriteria[].id`
// and `conformityAssessment[].assessedFacility[].facility.registeredId`. The
// v0.7.0 extractor is reused, and the subject summary falls back to the
// generic top-level `id` and `name`.
//
// The v1 attestation has no `referenceScheme`. It names schemes under
// `coverage`, `licensedByScheme` and `schemeDeclaration`, and a standard or
// regulation it covers under `coverage` too, where an assessment no longer
// carries `referenceStandard` or `referenceRegulation`. The extracted
// references therefore carry no scheme URL and no standard or regulation
// URLs. A criterion that points at a scheme profile, a standard or a
// regulation is still read as a criterion. A party, facility or product that
// carries no `registeredId` yields no reference.
//
// This version wires no conformity claim extractor. The conformity vocabulary
// check takes one scheme and one optional profile. A v1 attestation can name
// several schemes or none and has no profile field, and which of those the
// check reads is not yet decided.
//
// v1 bridges only extract, as the passport's 0.8.0 version records, so the
// builder refuses with a named error.
import { refuseToBuild } from '../../../../primitives/refuse-to-build.js';
import type { VersionSpec } from '../../../../types.js';
import { extractDccRefs } from '../v070/extractor.js';

export const dccV080Spec: VersionSpec = {
  builder: refuseToBuild('DigitalConformityCredential', '0.8.0'),
  extractor: extractDccRefs,
};
