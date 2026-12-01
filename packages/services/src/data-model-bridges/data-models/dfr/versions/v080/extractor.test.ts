import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SubjectBuildingNotSupportedError } from '../../../../errors.js';
import { makeBridge } from '../../../../make-bridge.js';
import type { BridgeEntities, ExtractedRefs, SubjectSummary } from '../../../../types.js';
import { dfrV080Spec } from './index.js';

// The upstream 0.8.0 facility record samples (the UNTP v1 candidate) as
// published in the spec-untp repository at commit
// 4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300, path
// artefacts/samples/v0.8.0/dfr/ (https://opensource.unicc.org/un/unece/uncefact/spec-untp),
// checked in under the same file names. The expected references and summaries
// below are read by hand from those files, and show that the paths the v0.7.0
// extractor reads hold for them.
function loadSample(fileName: string): Record<string, unknown> {
  const credential = JSON.parse(readFileSync(join(__dirname, '__fixtures__', fileName), 'utf-8')) as {
    credentialSubject: Record<string, unknown>;
  };
  return credential.credentialSubject;
}

const COPPERMARK = 'https://sample-scheme.coppermark.org/criteria';
const RESPONSIBLE_BUSINESS = 'https://sample-scheme.responsiblebusiness.org/criteria';

const samples: { fileName: string; refs: ExtractedRefs; summary: SubjectSummary }[] = [
  {
    fileName: 'DigitalFacilityRecord_instance.json',
    refs: {
      products: [],
      organisations: [{ id: 'MINE-001' }],
      facilities: [{ id: 'fac-001' }],
      conformity: {
        // Every claim cites criteria only; none names a standard or regulation.
        standardUrls: [],
        regulationUrls: [],
        criteriaUrls: [`${COPPERMARK}/ghg-management/v3`, `${COPPERMARK}/water-stewardship/v3`],
      },
    },
    summary: { id: 'https://facility-register.example.com/fac-001', name: 'Sample Copper Mine' },
  },
  {
    fileName: 'DigitalFacilityRecord_smelter_instance.json',
    refs: {
      products: [],
      organisations: [{ id: 'REF-001' }],
      facilities: [{ id: 'fac-002' }],
      conformity: {
        standardUrls: [],
        regulationUrls: [],
        criteriaUrls: [
          `${COPPERMARK}/ghg-management/v3`,
          `${COPPERMARK}/air-emissions-control/v3`,
          `${COPPERMARK}/recycled-feedstock/v3`,
        ],
      },
    },
    summary: { id: 'https://facility-register.example.com/fac-002', name: 'Sample Copper Refinery' },
  },
  {
    fileName: 'DigitalFacilityRecord_battery_instance.json',
    refs: {
      products: [],
      organisations: [{ id: 'BAT-001' }],
      facilities: [{ id: 'fac-003' }],
      conformity: {
        standardUrls: [],
        regulationUrls: [],
        criteriaUrls: [
          `${RESPONSIBLE_BUSINESS}/ghg-reporting/v8`,
          `${RESPONSIBLE_BUSINESS}/renewable-energy/v8`,
          `${RESPONSIBLE_BUSINESS}/waste-management/v8`,
        ],
      },
    },
    summary: { id: 'https://facility-register.example.com/fac-003', name: 'Sample Battery Factory' },
  },
];

describe('DFR bridge (v0.8.0)', () => {
  const bridge = makeBridge(dfrV080Spec);

  describe.each(samples)('published sample $fileName', ({ fileName, refs, summary }) => {
    const subject = loadSample(fileName);

    it('extracts the facility, owner and conformity references', () => {
      expect(bridge.extractRefs(subject)).toEqual(refs);
    });

    it('summarises the facility by its top-level id and name', () => {
      expect(bridge.extractSubjectSummary(subject)).toEqual(summary);
    });

    it('carries no conformity claim', () => {
      expect(bridge.extractConformityClaim(subject)).toBeNull();
      expect(bridge.extractConformityClaimWithProvenance(subject)).toBeNull();
    });
  });

  it('extracts no facility reference from a facility that carries only an id, a name and a country', () => {
    // 0.8.0 no longer requires `registeredId`, and the facility's `id` is not read as one.
    const minimal = {
      type: ['Facility'],
      id: 'https://facility-register.example.com/fac-003',
      name: 'Sample Battery Factory',
      countryOfOperation: { countryCode: 'DE' },
    };

    expect(bridge.extractRefs(minimal).facilities).toEqual([]);
    expect(bridge.extractSubjectSummary(minimal)).toEqual({
      id: 'https://facility-register.example.com/fac-003',
      name: 'Sample Battery Factory',
    });
  });

  it('refuses to build a subject, naming the facility record and its version', () => {
    const build = () => bridge.buildSubject({} as BridgeEntities);

    expect(build).toThrow(SubjectBuildingNotSupportedError);
    expect(build).toThrow(
      'Building a DigitalFacilityRecord 0.8.0 credential subject is not supported; this bridge only extracts.',
    );
  });
});
