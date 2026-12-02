import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SubjectBuildingNotSupportedError } from '../../../../errors.js';
import { createBridgeEntities } from '../../../../__fixtures__/entities.js';
import { makeBridge } from '../../../../make-bridge.js';
import type { CredentialSubject, ExtractedRefs, SubjectSummary } from '../../../../types.js';
import { diaV080Spec } from './index.js';

// The upstream 0.8.0 identity anchor samples (the UNTP v1 candidate) as
// published at https://untp.unece.org/artefacts/samples/v0.8.0/dia/, checked
// in byte for byte under the same file names. The expected references and
// summaries below are read by hand from those files.
function loadSample(fileName: string): CredentialSubject {
  const credential = JSON.parse(readFileSync(join(__dirname, '__fixtures__', fileName), 'utf-8')) as {
    credentialSubject: CredentialSubject;
  };
  return credential.credentialSubject;
}

const EMPTY_REFS: ExtractedRefs = { organisations: [], facilities: [], products: [] };

const samples: { fileName: string; refs: ExtractedRefs; summary: SubjectSummary }[] = [
  {
    fileName: 'DigitalIdentityAnchor_instance.json',
    // A business register entry.
    refs: { organisations: [{ id: 'BR-12345678' }], facilities: [], products: [] },
    summary: { id: 'did:web:sample-company.example.com', name: 'Sample Company Pty Ltd' },
  },
  {
    fileName: 'DigitalIdentityAnchor_mine_instance.json',
    // A mining licence held in a register of type `facility`.
    refs: { organisations: [], facilities: [{ id: 'ML-0012' }], products: [] },
    summary: { id: 'did:web:sample-mine.example.com', name: 'Sample Mine Operator Ltd' },
  },
  {
    fileName: 'DigitalIdentityAnchor_land_multiregister_instance.json',
    // A land title. The business register entry under `alsoKnownAs` is not a registration.
    refs: { organisations: [], facilities: [{ id: 'LT-41872' }], products: [] },
    summary: { id: 'did:web:sample-company.example.com', name: 'Sample Company Pty Ltd' },
  },
  {
    fileName: 'DigitalIdentityAnchor_membership_instance.json',
    // A membership register entry links to no entity.
    refs: EMPTY_REFS,
    summary: { id: 'did:web:sample-beekeeper.example.com', name: 'Sample Beekeeper' },
  },
];

function registration(registeredId: unknown, registerType?: unknown): Record<string, unknown> {
  return {
    type: ['RegisteredIdentity'],
    registeredId,
    register: { type: ['Register'], id: 'https://register.example.com', name: 'Register', registerType },
  };
}

// Issuance links a v1 identity anchor to the tenant's organisation, facility
// or product through these references. Each case fails if a registration is read from the wrong path,
// filed under the wrong list, or a non-string identifier reaches a lookup.
describe('DIA bridge (v0.8.0)', () => {
  const bridge = makeBridge(diaV080Spec);

  describe.each(samples)('published sample $fileName', ({ fileName, refs, summary }) => {
    const subject = loadSample(fileName);

    it('extracts one reference per registration, by register type', () => {
      expect(bridge.extractRefs(subject)).toEqual(refs);
    });

    it('summarises the recognised entity by its top-level id and name', () => {
      expect(bridge.extractSubjectSummary(subject)).toEqual(summary);
    });

    it('carries no conformity claim', () => {
      expect(bridge.extractConformityClaim(subject)).toBeNull();
    });
  });

  it('keeps registration order, skips identifiers that are not non-empty strings and links no membership', () => {
    const subject = {
      ...loadSample('DigitalIdentityAnchor_instance.json'),
      registration: [
        registration('LT-1', 'land'),
        registration(['X'], 'business'),
        registration('BR-2', 'business'),
        registration('MB-3', 'membership'),
      ],
    };

    expect(bridge.extractRefs(subject)).toEqual({
      facilities: [{ id: 'LT-1' }],
      organisations: [{ id: 'BR-2' }],
      products: [],
    });
  });

  it('keeps several registrations of mixed types in their order within each list', () => {
    const subject = {
      ...loadSample('DigitalIdentityAnchor_instance.json'),
      registration: [
        registration('BR-1', 'business'),
        registration('FAC-1', 'facility'),
        registration('PRD-1', 'product'),
        registration('LT-1', 'land'),
        registration('BR-2', 'business'),
      ],
    };

    expect(bridge.extractRefs(subject)).toEqual({
      organisations: [{ id: 'BR-1' }, { id: 'BR-2' }],
      facilities: [{ id: 'FAC-1' }, { id: 'LT-1' }],
      products: [{ id: 'PRD-1' }],
    });
  });

  it.each([
    ['a list', ['BR-1']],
    ['a number', 12345],
    ['an empty string', ''],
    ['whitespace only', '   '],
    ['absent', undefined],
  ])('skips a registration whose registeredId is %s', (_label, registeredId) => {
    const subject = { registration: [registration(registeredId, 'business'), registration('BR-2', 'business')] };

    expect(bridge.extractRefs(subject)).toEqual({ organisations: [{ id: 'BR-2' }], facilities: [], products: [] });
  });

  it.each(['accreditation', 'asset', 'membership', 'trademark', 'Business', 'unknown', undefined])(
    'links no entity for register type %s',
    (registerType) => {
      expect(bridge.extractRefs({ registration: [registration('ID-1', registerType)] })).toEqual(EMPTY_REFS);
    },
  );

  it('links no entity for a registration with no register', () => {
    expect(bridge.extractRefs({ registration: [{ registeredId: 'BR-1' }, null] })).toEqual(EMPTY_REFS);
  });

  it.each([
    ['absent', {}],
    ['an object', { registration: { registeredId: 'BR-1', register: { registerType: 'business' } } }],
    ['a string', { registration: 'BR-1' }],
  ])('returns empty references when registration is %s', (_label, subject) => {
    expect(bridge.extractRefs(subject as CredentialSubject)).toEqual(EMPTY_REFS);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'did:web:sample-company.example.com'],
  ])('returns empty references when the subject is %s', (_label, subject) => {
    expect(bridge.extractRefs(subject as unknown as CredentialSubject)).toEqual(EMPTY_REFS);
  });

  it('returns a registeredId without its surrounding whitespace', () => {
    const subject = { registration: [registration('  BR-1  ', 'business')] };

    expect(bridge.extractRefs(subject)).toEqual({ organisations: [{ id: 'BR-1' }], facilities: [], products: [] });
  });

  it('ignores the v0.7.0 top-level registeredId and registerType', () => {
    expect(bridge.extractRefs({ registeredId: 'BR-1', registerType: 'business' })).toEqual(EMPTY_REFS);
  });

  it('refuses to build a subject, naming the identity anchor and its version', () => {
    const build = () => bridge.buildSubject(createBridgeEntities());

    expect(build).toThrow(SubjectBuildingNotSupportedError);
    expect(build).toThrow(
      'Building a DigitalIdentityAnchor 0.8.0 credential subject is not supported; this bridge only extracts.',
    );
  });
});
