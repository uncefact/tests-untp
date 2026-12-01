import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeBridge } from '../../../../make-bridge.js';
import { SubjectBuildingNotSupportedError } from '../../../../errors.js';
import { createBridgeEntities } from '../../../../__fixtures__/entities.js';
import { dccV080Spec } from './index.js';

// The upstream 0.8.0 conformity credential sample (the UNTP v1 candidate) as
// published in the spec-untp repository at commit
// 4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300, path
// artefacts/samples/v0.8.0/dcc/ConformityCredential_cathode_scheme_instance.json
// (https://opensource.unicc.org/un/unece/uncefact/spec-untp). The expected
// references and summary below are read by hand from that file.
const cathodeSample = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'ConformityCredential_instance.json'), 'utf-8'),
) as { '@context': string[]; credentialSubject: Record<string, unknown> };

const SCSA_PROFILE = 'https://sample-scsa.example.org/profiles/responsible-cathode-production/v1.0';

describe('DCC bridge (v0.8.0)', () => {
  const bridge = makeBridge(dccV080Spec);

  it('extracts the party, facility and criteria references from the published sample', () => {
    expect(bridge.extractRefs(cathodeSample.credentialSubject)).toEqual({
      organisations: [{ id: 'REF-001' }],
      // Two assessments name the same facility; the extractor keeps it once.
      facilities: [{ id: 'fac-002' }],
      // The sample assesses a facility and an organisation, never a product.
      products: [],
      conformity: {
        standardUrls: [],
        regulationUrls: [],
        criteriaUrls: [`${SCSA_PROFILE}/criterion/4.2`, `${SCSA_PROFILE}/criterion/6.1`, SCSA_PROFILE],
      },
    });
  });

  it('summarises the subject by its own id and name', () => {
    expect(bridge.extractSubjectSummary(cathodeSample.credentialSubject)).toEqual({
      id: 'https://sample-scsa-cab.example.com/attestation/SCSA-CATH-2025-003',
      name: 'SCSA Responsible Cathode Production Certificate \u2014 Sample Copper Refinery',
    });
  });

  it('carries no conformity claim for CVC validation', () => {
    expect(bridge.extractConformityClaim(cathodeSample.credentialSubject)).toBeNull();
    expect(bridge.extractConformityClaimWithProvenance(cathodeSample.credentialSubject)).toBeNull();
  });

  it('refuses to build a subject, naming the conformity credential and its version', () => {
    const build = () => bridge.buildSubject(createBridgeEntities());
    expect(build).toThrow(SubjectBuildingNotSupportedError);
    expect(build).toThrow(
      'Building a DigitalConformityCredential 0.8.0 credential subject is not supported; this bridge only extracts.',
    );
  });
});
