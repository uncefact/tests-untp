// UNTP v1 (published upstream as 0.8.0) changes the Digital Identity Anchor
// subject. In v0.7.0 the subject is the RegisteredIdentity, with
// `registeredId` and `registerType` at its top level. In v1 the subject is a
// RecognizedEntity with its own `id` and `name`, and each registration it
// anchors sits in `registration[]`, carrying `registeredId` and naming its
// register's type under `register.registerType`. The v0.7.0 extractor reads
// none of those paths, so this version has its own, which maps register types
// to entity lists the way v0.7.0 does. The subject summary falls back to the
// generic top-level `id` and `name`.
//
// v1 bridges only extract, as the passport's 0.8.0 version records, so the
// builder refuses with a named error.
import { refuseToBuild } from '../../../../primitives/refuse-to-build.js';
import type { VersionSpec } from '../../../../types.js';
import { extractDiaV080Refs } from './extractor.js';

export const diaV080Spec: VersionSpec = {
  builder: refuseToBuild('DigitalIdentityAnchor', '0.8.0'),
  extractor: extractDiaV080Refs,
};
