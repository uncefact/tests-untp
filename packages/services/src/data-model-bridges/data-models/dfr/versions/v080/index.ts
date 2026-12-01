// UNTP v1 (published upstream as 0.8.0) keeps every Digital Facility Record
// field the v0.7.0 extractor reads at the same path: the subject is the
// Facility, with `registeredId`, `relatedParty[].party.registeredId` and the
// `performanceClaim[].reference*` lists. The v0.7.0 extractor is reused, and
// the subject summary falls back to the generic top-level `id` and `name`.
// A v1 facility may carry no `registeredId`, which the schema no longer
// requires, and then yields no facility reference.
//
// This version has no builder of its own, because v1 bridges only extract (see
// the 0.8.0 Digital Product Passport bridge). `VersionSpec` still requires a
// builder, so this one refuses with a named error instead of producing a
// v0.7.0-shaped subject that would not be a v1 facility record.
import { refuseToBuild } from '../../../../primitives/refuse-to-build.js';
import type { VersionSpec } from '../../../../types.js';
import { extractDfrRefs } from '../v070/extractor.js';

export const dfrV080Spec: VersionSpec = {
  builder: refuseToBuild('DigitalFacilityRecord', '0.8.0'),
  extractor: extractDfrRefs,
};
