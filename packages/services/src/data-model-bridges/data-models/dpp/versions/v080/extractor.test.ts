import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeBridge } from '../../../../make-bridge.js';
import { dppV080Spec } from './index.js';

// The upstream 0.8.0 passport sample (the UNTP v1 candidate) as published in
// the spec-untp repository at commit
// 4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300, path
// artefacts/samples/v0.8.0/dpp/DigitalProductPassport_battery_instance.json
// (https://opensource.unicc.org/un/unece/uncefact/spec-untp). The expected
// references below are read by hand from that file, and show that the paths
// the v0.7.0 extractor reads hold for it.
const batterySample = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'DigitalProductPassport_instance.json'), 'utf-8'),
) as { '@context': string[]; credentialSubject: Record<string, unknown> };

const BATTERY_REGULATION = 'https://eur-lex.europa.eu/eli/reg/2023/1542/oj';

describe('DPP bridge (v0.8.0)', () => {
  const bridge = makeBridge(dppV080Spec);

  it('extracts the product, party, facility and conformity references from the published sample', () => {
    expect(bridge.extractRefs(batterySample.credentialSubject)).toEqual({
      products: [{ id: 'BAT-NMC811-75', batchNumber: '2025-SZG-0342', serialNumber: 'BAT-75-2025-00471' }],
      organisations: [{ id: 'BAT-001' }],
      facilities: [{ id: 'fac-003' }],
      conformity: {
        // Only the fourth claim names a standard.
        standardUrls: ['https://www.oecd.org/corporate/mne/mining.htm'],
        // Every claim cites the same regulation; the extractor keeps one entry per citation.
        regulationUrls: [BATTERY_REGULATION, BATTERY_REGULATION, BATTERY_REGULATION, BATTERY_REGULATION],
        criteriaUrls: [
          'https://sample-scheme.responsiblebusiness.org/criteria/ghg-reporting/v8',
          'https://sample-scheme.responsiblebusiness.org/criteria/recycled-content/v8',
          'https://sample-scheme.responsiblebusiness.org/criteria/energy-efficiency/v8',
          'https://sample-scheme.responsiblebusiness.org/criteria/responsible-minerals/v8',
        ],
      },
    });
  });

  it('carries no conformity claim for CVC validation', () => {
    expect(bridge.extractConformityClaimWithProvenance(batterySample.credentialSubject)).toBeNull();
  });
});
