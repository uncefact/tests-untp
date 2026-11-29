// UNTP v1 (published upstream as 0.8.0) keeps every Digital Product Passport
// field the v0.7.0 extractor reads at the same path: the subject is the
// Product, with `modelNumber`, `batchNumber`, `itemNumber`,
// `relatedParty[].party.registeredId`, `producedAtFacility.registeredId` and
// the `performanceClaim[].reference*` lists. The v0.7.0 extractor is reused,
// and the subject summary falls back to the generic top-level `id` and `name`.
//
// This version has no builder of its own. The product owner decided on
// 24 November 2026 that v1 bridges only extract: building subjects is for the
// Reference Implementation's entry screens once they exist, and issuance
// takes the caller's own payload. `VersionSpec` still requires a builder, so
// this one refuses with a named error instead of producing a v0.7.0-shaped
// subject that would not be a v1 passport.
import type { BridgeEntities, CredentialSubject, VersionSpec } from '../../../../types.js';
import { extractDppRefs } from '../v070/extractor.js';

/** Thrown when a bridge is asked to build a subject for a version it only reads. */
export class SubjectBuildingNotSupportedError extends Error {
  constructor(dataModelType: string, version: string) {
    super(`Building a ${dataModelType} ${version} credential subject is not supported; this bridge only extracts.`);
    this.name = 'SubjectBuildingNotSupportedError';
  }
}

function refuseToBuild(_entities: BridgeEntities): CredentialSubject {
  throw new SubjectBuildingNotSupportedError('DigitalProductPassport', '0.8.0');
}

export const dppV080Spec: VersionSpec = {
  builder: refuseToBuild,
  extractor: extractDppRefs,
};
