/**
 * UNTP v1 (0.8.0) issue, verify and render matrix.
 *
 * For each UNTP v1 credential type:
 *   1. Issues the upstream 0.8.0 sample through `POST /api/v1/credentials`,
 *      with the run's id, issuer and validity window and a render method
 *      pointing at the seeded system default template for the type's 0.8.0
 *      model. A row may adjust a copy of the sample before it is issued.
 *   2. Reads the library record and the stored envelope, and checks the
 *      signed credential's 0.8.0 context and its revocation status entry.
 *   3. Re-verifies the library record and requires the schema conformance
 *      check to pass for the generation that request started.
 *   4. Uploads the envelope to the Playground and requires every validation
 *      step of the instance to pass.
 *   5. Opens the credential on the verify page, which is the only place the
 *      real renderer runs, and checks what the verifier sees.
 *
 * The matrix is the single source of truth for which v1 credential types are
 * exercised; adding a type is a one-row change to MATRIX. The cases after the
 * matrix are not about a type and run once, on the product passport.
 *
 * Every case that expects a rendering fails on a blank render panel, which is
 * what the page shows when expansion or rendering throws.
 */

import { config, runnerReachableUri, runTag } from '../../../support/config';
import { waitForGeneration } from '../../../support/library';
import { decodeStoredCredential, expectStatusListIndex } from '../../../support/stored-credential';
import { readV070CredentialPayload } from '../../../support/v0.7-credential-payload';

const PLAYGROUND_BASE_URL = Cypress.env('PLAYGROUND_BASE_URL') || 'http://localhost:4000';

const V080_CONTEXT = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';
const V080_CONTEXT_FILE = '../../untp-utils/artefacts/context/untp/0.8.0/untp.json';
const FALLBACK_WARNING = `Rendering with the bundled copy of ${V080_CONTEXT}`;

// Values from the upstream battery sample
// (cypress/fixtures/untp-v0.8.0/DigitalProductPassport_battery_instance.json).
const PRODUCT_NAME = '75 kWh Li-ion Battery Pack';
const PARTY_DID = 'did:web:sample-battery.example.com';
const FACILITY_URL = 'https://facility-register.example.com/fac-003';
const FACILITY_NAME = 'Sample Battery Factory';
const MATERIAL_WITHOUT_FLAG = 'Copper cathode';
const HAZARDOUS_MATERIAL = 'Cobalt sulphate';
// Whole performance lines as the 0.8.0 template prints a claimed performance
// ("<metric>: <value> <unit>, score <code>"), so a different score, or
// "non-compliant", cannot pass.
const CARBON_FOOTPRINT_LINE = 'Product Carbon Footprint: 61 KGM, score B';
const DUE_DILIGENCE_LINE = 'Supplier Due Diligence Coverage: score compliant';

const DIGEST_ERROR = 'Error: Template hash does not match the provided digest';

// SHA-256 of the empty string as a base58btc multihash: a well-formed digest
// that cannot match any real template.
const OTHER_VALID_DIGEST = 'zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n';

// The Playground's validation steps for a credential (`TestCaseStepId` in
// packages/untp-playground/constants.ts), each rendered as a `<id>-row` with a
// `<id>-status-icon-<status>` icon once the instance is expanded.
const PLAYGROUND_STEPS = [
  'proof-type',
  'vcdm-version',
  'vcdm-schema-validation',
  'verification',
  'untp-schema-validation',
  'context',
];

type CredentialPayload = Record<string, any>;
type RenderMethod = Record<string, unknown>;
type IssuedCredential = { credentialId: string; storageUri: string; digestMultibase: string };

/** One check on the verify page's rendered panel; `assert` runs within the panel. */
interface RenderedAssertion {
  description: string;
  assert: () => void;
}

interface MatrixEntry {
  /** RI credential type discriminator, used in the issue body and the Playground group. */
  credentialType: string;
  /** Key of the 0.8.0 sample read by `readV070CredentialPayload`. */
  templateDir: string;
  /** Names an adjusted row in its test title. */
  variant?: string;
  /** Changes a copy of the sample before it is issued, for a minimal or enriched variant. */
  adjust?: (payload: CredentialPayload) => void;
  /** Checks on the signed credential read back from storage, beyond those every row gets. */
  signed?: (credential: CredentialPayload) => void;
  /** What the verify page must show for the issued credential. */
  rendered: RenderedAssertion[];
}

// A second criterion for the first assessment of the conformity sample, which
// carries one criterion per assessment. It gives the hierarchy links distinct
// addresses so each is seen at its own path in the signed credential.
const SECOND_CRITERION = {
  type: ['Criterion'],
  criteriaType: 'scheme-criterion',
  id: 'https://sample-scsa.example.org/profiles/responsible-cathode-production/v1.0/criterion/4.3',
  name: 'Process Water Discharge Quality',
  isPartOf: 'https://sample-scsa.example.org/links/part-of',
  isRequiredBy: 'https://sample-scsa.example.org/links/required-by',
  isVersionOf: 'https://sample-scsa.example.org/links/version-of',
  conformityTopic: [
    {
      type: ['ConformityTopic'],
      id: 'https://test.uncefact.org/vocabulary/conformity-topics/chemical-safety',
      name: 'Chemical Safety',
    },
  ],
};
const ASSESSMENT_PART_OF = 'https://sample-scsa.example.org/links/assessment-part-of';

function withSecondCriterion(payload: CredentialPayload) {
  const assessment = payload.credentialSubject.conformityAssessment[0];
  expect(assessment.assessmentCriteria, 'the sample carries one criterion per assessment').to.have.length(1);
  assessment.assessmentCriteria.push(JSON.parse(JSON.stringify(SECOND_CRITERION)));
  assessment.isPartOf = ASSESSMENT_PART_OF;
  return assessment.assessmentCriteria[1] as CredentialPayload;
}

const MATRIX: MatrixEntry[] = [
  {
    credentialType: 'DigitalProductPassport',
    templateDir: 'digital_product_passport',
    rendered: [
      {
        description: 'the product name',
        assert: () => cy.contains(PRODUCT_NAME).should('be.visible'),
      },
      {
        description: 'the rated capacity',
        assert: () => cy.contains(/\b150\s*Ah\b/).should('be.visible'),
      },
      {
        description: 'the whole carbon footprint performance line',
        assert: () =>
          cy
            .contains('p.performance-item', 'Product Carbon Footprint:')
            .should('be.visible')
            .and('have.text', CARBON_FOOTPRINT_LINE),
      },
      {
        description: 'the whole due diligence performance line',
        assert: () =>
          cy
            .contains('p.performance-item', 'Supplier Due Diligence Coverage:')
            .should('be.visible')
            .and('have.text', DUE_DILIGENCE_LINE),
      },
      {
        // The sample's recycled fraction for graphite is 0; anchored so that
        // "Recycled 0.5" cannot pass.
        description: 'a recycled fraction of 0 for graphite',
        assert: () =>
          cy
            .contains('article', 'Graphite (anode material)')
            .contains('p.composition-tag-item', /^Recycled 0$/)
            .should('be.visible'),
      },
      {
        description: 'the facility as a link',
        assert: () => cy.get(`a[href="${FACILITY_URL}"]`).should('be.visible').and('contain.text', FACILITY_NAME),
      },
      {
        description: 'a DID party as text, not as a focusable link',
        assert: () => {
          cy.get(`a.untp-id-link[href="${PARTY_DID}"]`)
            .should('exist')
            .and('not.be.visible')
            .then(($anchor) => {
              $anchor[0].focus();
              expect($anchor[0].ownerDocument.activeElement, 'hidden DID anchor takes focus').not.to.eq($anchor[0]);
            });
          cy.contains('.untp-id-text', PARTY_DID).should('be.visible');
        },
      },
    ],
  },
  {
    credentialType: 'DigitalFacilityRecord',
    templateDir: 'digital_facility_record',
    rendered: [
      {
        description: 'the facility name',
        assert: () => cy.contains('Sample Battery Factory').should('be.visible'),
      },
      {
        // Scoped to its row: the sample's address ends in the same country.
        description: 'the country of operation by name and code',
        assert: () =>
          cy.contains('.table-item', 'Country of operation').should('be.visible').and('contain.text', 'Germany (DE)'),
      },
      {
        description: 'the emissions performance line',
        assert: () =>
          cy
            .contains('p.performance-item', 'Total GHG Emissions:')
            .should('be.visible')
            .and('contain.text', '8500 TNE'),
      },
      {
        description: 'the section headings of a full record',
        assert: () => {
          cy.contains('Material Usage').should('be.visible');
          cy.contains('Performance Claims').should('be.visible');
          cy.contains('Related Documents').should('be.visible');
        },
      },
    ],
  },
  {
    // The least a v1 facility record may carry: an id, a name, a country of
    // operation, and an address that holds only a country. The address
    // country differs from the operating country so each is seen on its own.
    credentialType: 'DigitalFacilityRecord',
    templateDir: 'digital_facility_record',
    variant: 'with only an id, a name and a country',
    adjust: (payload) => {
      const facility = payload.credentialSubject;
      payload.credentialSubject = {
        type: facility.type,
        id: facility.id,
        name: facility.name,
        countryOfOperation: facility.countryOfOperation,
        address: { addressCountry: { countryCode: 'JP', countryName: 'Japan' } },
      };
    },
    rendered: [
      {
        description: 'the facility name and both countries',
        assert: () => {
          cy.contains('Sample Battery Factory').should('be.visible');
          cy.contains('Germany (DE)').should('be.visible');
          cy.contains('Japan (JP)').should('be.visible');
        },
      },
      {
        description: 'no heading for a section that was left out',
        assert: () => {
          cy.contains('Material Usage').should('not.exist');
          cy.contains('Performance Claims').should('not.exist');
          cy.contains('Related Documents').should('not.exist');
        },
      },
    ],
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    rendered: [
      {
        description: 'the attestation name',
        assert: () => cy.contains('SCSA Responsible Cathode Production Certificate').should('be.visible'),
      },
      {
        description: 'what the attestation covers',
        assert: () => {
          cy.contains('Coverage').should('be.visible');
          // Scoped to the coverage row: the scheme that licensed the issuer
          // is the same scheme and is linked in another row.
          cy.contains('.table-item', 'Covers')
            .should('be.visible')
            .and('contain.text', 'Sample Copper Sustainability Alliance (SCSA)')
            .find('.conformity-topic-tag')
            .should('have.text', 'scheme');
        },
      },
      {
        description: 'a determination beside a measured performance',
        assert: () =>
          cy
            .contains('p.performance-item', 'Water Intensity:')
            .should('be.visible')
            .and('contain.text', '1.8 LTR')
            .and('contain.text', 'pass'),
      },
      {
        description: 'a determination on its own and its qualitative finding',
        assert: () => {
          cy.contains('Determination: pass').should('be.visible');
          cy.contains('No loss-of-containment or reportable exposure events').should('be.visible');
        },
      },
    ],
  },
  {
    // Two criteria in one assessment, the second carrying the hierarchy links.
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    variant: 'with a second criterion that carries parent links',
    adjust: (payload) => {
      withSecondCriterion(payload);
    },
    signed: (credential) => {
      const assessment = credential.credentialSubject.conformityAssessment[0];
      const criterion = assessment.assessmentCriteria[1];
      expect(criterion.isPartOf, 'criterion isPartOf').to.eq(SECOND_CRITERION.isPartOf);
      expect(criterion.isRequiredBy, 'criterion isRequiredBy').to.eq(SECOND_CRITERION.isRequiredBy);
      expect(criterion.isVersionOf, 'criterion isVersionOf').to.eq(SECOND_CRITERION.isVersionOf);
      expect(assessment.isPartOf, 'assessment isPartOf').to.eq(ASSESSMENT_PART_OF);
      expect(criterion.criteriaType, 'criterion type').to.eq('scheme-criterion');
      expect(criterion.conformityTopic[0].name, 'criterion topic').to.eq('Chemical Safety');
    },
    rendered: [
      {
        description: 'both criteria of the first assessment',
        assert: () => {
          cy.contains('Process Water Stewardship').should('be.visible');
          cy.contains(SECOND_CRITERION.name).should('be.visible');
        },
      },
    ],
  },
];

/** A v1 request the API must refuse, naming the field at fault. */
interface Refusal {
  credentialType: string;
  templateDir: string;
  /** What is wrong with the request, for the test title. */
  fault: string;
  /** Breaks a copy of the sample. */
  adjust: (payload: CredentialPayload) => void;
  /** The JSON pointer the refusal must name. */
  pointer: string;
}

const REFUSALS: Refusal[] = [
  {
    credentialType: 'DigitalFacilityRecord',
    templateDir: 'digital_facility_record',
    fault: 'no country of operation',
    adjust: (payload) => {
      delete payload.credentialSubject.countryOfOperation;
    },
    pointer: '/credentialSubject/countryOfOperation',
  },
  {
    credentialType: 'DigitalFacilityRecord',
    templateDir: 'digital_facility_record',
    fault: 'an address with no country',
    adjust: (payload) => {
      delete payload.credentialSubject.address.addressCountry;
    },
    pointer: '/credentialSubject/address/addressCountry',
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    fault: 'no evidence selection',
    adjust: (payload) => {
      delete payload.credentialSubject.evidenceSelection;
    },
    pointer: '/credentialSubject/evidenceSelection',
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    fault: 'a second criterion that has no type',
    adjust: (payload) => {
      delete withSecondCriterion(payload).criteriaType;
    },
    pointer: '/credentialSubject/conformityAssessment/0/assessmentCriteria/1/criteriaType',
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    fault: 'a second criterion that has no topic',
    adjust: (payload) => {
      delete withSecondCriterion(payload).conformityTopic;
    },
    pointer: '/credentialSubject/conformityAssessment/0/assessmentCriteria/1/conformityTopic',
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    fault: 'a criterion parent link that is not a URI',
    adjust: (payload) => {
      withSecondCriterion(payload).isPartOf = 'relative/parent';
    },
    pointer: '/credentialSubject/conformityAssessment/0/assessmentCriteria/1/isPartOf',
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    fault: 'a criterion requirement link that is not a URI',
    adjust: (payload) => {
      withSecondCriterion(payload).isRequiredBy = 'relative/requirement';
    },
    pointer: '/credentialSubject/conformityAssessment/0/assessmentCriteria/1/isRequiredBy',
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    fault: 'a criterion version link that is not a URI',
    adjust: (payload) => {
      withSecondCriterion(payload).isVersionOf = 'relative/version';
    },
    pointer: '/credentialSubject/conformityAssessment/0/assessmentCriteria/1/isVersionOf',
  },
  {
    credentialType: 'DigitalConformityCredential',
    templateDir: 'digital_conformity_credential',
    fault: 'an assessment parent link that is not a URI',
    adjust: (payload) => {
      withSecondCriterion(payload);
      payload.credentialSubject.conformityAssessment[0].isPartOf = 'relative/parent';
    },
    pointer: '/credentialSubject/conformityAssessment/0/isPartOf',
  },
];

function verifyUrl(uri: string, digestMultibase: string): string {
  return `/verify?${new URLSearchParams({ uri, digestMultibase }).toString()}`;
}

/** The storage service's path segment for its configured API version (3.x full SemVer, later majors `vN`). */
function storageApiSegment(): string {
  const version = config.services.storage.apiVersion;
  const [major] = version.split('.');
  return major === '3' ? version : `v${major}`;
}

/** Answers the 0.8.0 context request from the bundled copy, as a working vocabulary host would. */
function serveV080Context(alias?: string) {
  cy.readFile(V080_CONTEXT_FILE).then((context) => {
    const route = cy.intercept(
      { method: 'GET', url: V080_CONTEXT },
      {
        statusCode: 200,
        body: context,
        headers: { 'content-type': 'application/ld+json', 'access-control-allow-origin': '*' },
      },
    );
    if (alias) route.as(alias);
  });
}

/** Opens a verify link with the page's console warnings and verify response captured. */
function openVerifyPage(url: string) {
  cy.intercept('POST', '/api/v1/credentials/verify').as('verify');
  cy.visit(url, {
    onBeforeLoad(win) {
      cy.spy(win.console, 'warn').as('consoleWarn');
    },
  });
}

/** The single rendered template, failing on a blank panel. */
function renderedTemplate() {
  return cy
    .get('[data-testid="rendered-template"]', { timeout: 60000 })
    .should('have.length', 1)
    .and(($panel) => {
      expect($panel.text().trim(), 'render panel text').not.to.eq('');
    });
}

/**
 * The credential summary rows, which the verify page renders only after the
 * credential verified. Waits as long as verification may take.
 */
function expectVerifiedCredentialRows(credentialType: string, validFrom: string) {
  cy.contains('li', 'Type', { timeout: 60000 }).should('be.visible').and('contain.text', credentialType);
  cy.contains('li', 'Valid from').should('be.visible').and('contain.text', validFrom.slice(0, 10));
}

function expectNoTemplateContent() {
  cy.get('[data-testid="rendered-template"]').should('not.exist');
  cy.contains(PRODUCT_NAME).should('not.exist');
}

/**
 * Starts a library re-verification and returns the record once the generation
 * that request reports has settled. A freshly issued record is already
 * complete at generation 1, so waiting on any other generation could pass on
 * the issuance result.
 */
function reverify(credentialId: string) {
  return cy.request({ method: 'POST', url: `/api/v1/library/${credentialId}/verify` }).then((verifyResponse) => {
    expect(verifyResponse.status).to.eq(202);
    const generation = verifyResponse.body.verification.generation as number;
    expect(generation, 'generation started by the verify request').to.be.a('number');
    return waitForGeneration(credentialId, undefined, generation);
  });
}

describe('UNTP v1 issue, verify and render matrix', { testIsolation: false }, () => {
  const RUN_ID = runTag();
  const VALID_FROM = new Date().toISOString();
  const VALID_UNTIL = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString();
  let defaultDidValue: string;
  // The system default 0.8.0 render method for each credential type.
  const renderMethods: Record<string, RenderMethod> = {};
  // The credential each unadjusted row issued, by type, for the once-only cases.
  const issuedByType: Record<string, IssuedCredential> = {};

  // The Cypress browser runs on the test runner, outside the stack's network
  // and DNS, so without this every render would fetch the context from the
  // public vocabulary host. The tests about loading the context register
  // their own answer, which takes precedence over this one.
  beforeEach(() => {
    serveV080Context();
  });

  function issueV1Credential(
    credentialType: string,
    templateDir: string,
    caseName: string,
    adjust?: (payload: CredentialPayload) => void,
  ) {
    return readV070CredentialPayload({
      version: '0.8.0',
      templateDir,
      credentialId: `urn:uuid:e2e-v080-${credentialType}-${caseName}-${RUN_ID}`,
      issuerDid: defaultDidValue,
      issuerName: `E2E issuer ${RUN_ID}`,
      validFrom: VALID_FROM,
      validUntil: VALID_UNTIL,
    }).then((credentialPayload) => {
      credentialPayload.renderMethod = [renderMethods[credentialType]];
      adjust?.(credentialPayload);
      return cy
        .request({
          method: 'POST',
          url: '/api/v1/credentials',
          body: {
            credentialPayload,
            credentialType,
            version: '0.8.0',
            statusPurposes: ['revocation'],
            storageOptions: { encrypt: false },
          },
        })
        .then((issueResponse) => {
          expect(issueResponse.status).to.eq(201);
          expect(issueResponse.body.credentialId).to.be.a('string');
          const credentialId = issueResponse.body.credentialId as string;
          return cy.request({ method: 'GET', url: `/api/v1/library/${credentialId}` }).then((libraryResponse) => {
            expect(libraryResponse.status).to.eq(200);
            expect(libraryResponse.body.id).to.eq(credentialId);
            expect(libraryResponse.body.storageUri).to.be.a('string');
            const issued: IssuedCredential = {
              credentialId,
              storageUri: libraryResponse.body.storageUri as string,
              digestMultibase: libraryResponse.body.digestMultibase as string,
            };
            return issued;
          });
        });
    });
  }

  /** The passport the product passport row issued, which the once-only cases use. */
  function passport(): IssuedCredential {
    const issued = issuedByType.DigitalProductPassport;
    expect(issued, 'the product passport row issued a credential').to.exist;
    return issued;
  }

  function issueV1Passport(caseName: string, adjust?: (payload: CredentialPayload) => void) {
    return issueV1Credential('DigitalProductPassport', 'digital_product_passport', caseName, adjust);
  }

  before(function () {
    cy.apiLogin();

    cy.request('/api/v1/dids').then((response) => {
      expect(response.status).to.eq(200);
      const defaultDid = (response.body.data as Array<{ did: string; isDefault: boolean }>).find((d) => d.isDefault);
      expect(defaultDid, 'A default DID must be configured for the tenant').to.exist;
      defaultDidValue = defaultDid!.did;
    });

    [...new Set(MATRIX.map((entry) => entry.credentialType))].forEach((credentialType) => {
      cy.request(`/api/v1/data-models?credentialType=${credentialType}&version=0.8.0&isExtension=false`).then(
        (modelsResponse) => {
          expect(modelsResponse.status).to.eq(200);
          const models = modelsResponse.body.data as Array<{ id: string; version: string }>;
          expect(models, `one system 0.8.0 ${credentialType} model`).to.have.length(1);
          cy.request(`/api/v1/render-templates?dataModelId=${models[0].id}`).then((templatesResponse) => {
            expect(templatesResponse.status).to.eq(200);
            const defaults = (templatesResponse.body.data as Array<Record<string, any>>).filter((t) => t.isDefault);
            expect(defaults, `one default template for the 0.8.0 ${credentialType} model`).to.have.length(1);
            const template = defaults[0];
            expect(template.renderMethodType).to.eq('RenderTemplate2024');
            expect(template.storageUrl)
              .to.be.a('string')
              .and.match(/^https?:\/\//);
            expect(template.digestMultibase).to.be.a('string').and.not.be.empty;
            renderMethods[credentialType] = {
              type: ['RenderTemplate2024'],
              name: template.name,
              url: template.storageUrl,
              mediaType: 'text/html',
              digestMultibase: template.digestMultibase,
            };
          });
        },
      );
    });
  });

  // Deletes the storage objects recorded in the run state, and fails this
  // hook naming any delete the storage service refused.
  after(() => {
    cy.task('retireStorageObjects');
  });

  MATRIX.forEach((entry, rowIndex) => {
    const caseName = entry.adjust ? `row${rowIndex}` : 'sample';

    const subject = entry.variant ? `${entry.credentialType} ${entry.variant}` : entry.credentialType;

    it(`issues a v1 ${subject}, verifies it in the library and the Playground, and renders it`, () => {
      issueV1Credential(entry.credentialType, entry.templateDir, caseName, entry.adjust).then((issued) => {
        if (!entry.adjust) issuedByType[entry.credentialType] = issued;

        cy.request({ method: 'GET', url: runnerReachableUri(issued.storageUri) }).then((storedResponse) => {
          expect(storedResponse.status).to.eq(200);
          const envelopedVc = storedResponse.body;
          const credential = decodeStoredCredential(envelopedVc);
          expect(credential['@context'][1], `${entry.credentialType} UNTP context`).to.eq(V080_CONTEXT);
          entry.signed?.(credential);
          expect(credential.credentialStatus, `${entry.credentialType} credentialStatus shape`).to.be.an('object');
          expect(Array.isArray(credential.credentialStatus), `${entry.credentialType} credentialStatus array`).to.eq(
            false,
          );
          expect(credential.credentialStatus.statusPurpose, `${entry.credentialType} revocation status entry`).to.eq(
            'revocation',
          );
          expectStatusListIndex(
            credential.credentialStatus.statusListIndex,
            `${entry.credentialType} statusListIndex`,
            'signed',
            '0.8.0',
          );

          reverify(issued.credentialId).then((record) => {
            expect(record.verification.state).to.eq('complete');
            expect(record.verification.checks.schemaConformance, 'library schema conformance').to.eq('pass');
          });

          cy.origin(
            PLAYGROUND_BASE_URL,
            { args: { vc: envelopedVc, credentialType: entry.credentialType, steps: PLAYGROUND_STEPS } },
            ({ vc, credentialType, steps }) => {
              cy.visit('/');
              cy.get('[data-testid="credential-upload"]').should('be.visible');
              cy.get('[data-testid="credential-upload-input"]').selectFile(
                {
                  contents: Cypress.Buffer.from(JSON.stringify(vc)),
                  fileName: 'credential.json',
                  mimeType: 'application/json',
                },
                { force: true },
              );

              // Each visit uploads exactly one credential. The instance's
              // header icon is `success` only once every step has passed; the
              // verification step calls the configured VC service, so the
              // timeout allows for that round trip. The instance mounts
              // collapsed, so it is opened to read each step's own icon.
              cy.get(`[data-testid="${credentialType}-group-header"]`, { timeout: 60000 })
                .parent()
                .within(() => {
                  cy.get('[data-testid="credential-instance-header"]')
                    .should('have.length', 1)
                    .find('[data-testid$="-status-icon-success"]', { timeout: 60000 })
                    .should('exist');
                  cy.get('[data-testid="credential-instance-header"]').click();
                  cy.get('[data-testid="credential-instance-body"]').within(() => {
                    steps.forEach((step: string) => {
                      cy.get(`[data-testid="${step}-row"]`)
                        .should('have.length', 1)
                        .find(`[data-testid="${step}-status-icon-success"]`)
                        .should('exist');
                    });
                  });
                });
            },
          );
        });

        openVerifyPage(verifyUrl(issued.storageUri, issued.digestMultibase));
        expectVerifiedCredentialRows(entry.credentialType, VALID_FROM);
        renderedTemplate().within(() => {
          entry.rendered.forEach(({ description, assert }) => {
            cy.log(`renders ${description}`);
            assert();
          });
        });
      });
    });
  });

  REFUSALS.forEach((refusal) => {
    it(`refuses a v1 ${refusal.credentialType} with ${refusal.fault}, naming ${refusal.pointer}`, () => {
      readV070CredentialPayload({
        version: '0.8.0',
        templateDir: refusal.templateDir,
        credentialId: `urn:uuid:e2e-v080-${refusal.credentialType}-refused-${RUN_ID}`,
        issuerDid: defaultDidValue,
        issuerName: `E2E issuer ${RUN_ID}`,
        validFrom: VALID_FROM,
        validUntil: VALID_UNTIL,
      }).then((credentialPayload) => {
        refusal.adjust(credentialPayload);
        cy.request({
          method: 'POST',
          url: '/api/v1/credentials',
          body: { credentialPayload, credentialType: refusal.credentialType, version: '0.8.0' },
          failOnStatusCode: false,
        }).then((response) => {
          expect(response.status).to.eq(400);
          expect(response.body.error, 'the refusal names the field').to.contain(refusal.pointer);
        });
      });
    });
  });

  it('shows no hazard statement for a material with no hazardous flag, and shows one for a hazardous material', () => {
    issueV1Passport('absent-flag', (payload) => {
      const material = (payload.credentialSubject.materialProvenance as Array<Record<string, unknown>>).find(
        (entry) => entry.name === MATERIAL_WITHOUT_FLAG,
      );
      expect(material, MATERIAL_WITHOUT_FLAG).to.exist;
      delete material!.hazardous;
    }).then((issued) => {
      openVerifyPage(verifyUrl(issued.storageUri, issued.digestMultibase));
      expectVerifiedCredentialRows('DigitalProductPassport', VALID_FROM);
      renderedTemplate().within(() => {
        cy.contains('article', MATERIAL_WITHOUT_FLAG).within(() => {
          cy.get('[class~="untp-flag-"]').should('exist').and('not.be.visible');
          // innerText leaves out what is not displayed.
          cy.root().then(($row) => expect(($row[0] as HTMLElement).innerText).not.to.match(/Hazard/));
        });
        // Positive control on the same page: the sample marks cobalt sulphate
        // hazardous, and the template shows that flag as "Yes" through CSS.
        cy.contains('article', HAZARDOUS_MATERIAL)
          .contains('p.composition-tag-item', 'Hazard')
          .should('be.visible')
          .and(($flag) => {
            const flag = $flag[0] as HTMLElement;
            const afterContent = flag.ownerDocument.defaultView!.getComputedStyle(flag, '::after').content;
            expect(afterContent, 'hazard flag value').to.eq('"Yes"');
          });
      });
    });
  });

  it('shows the digest error and no template content when the render method digest is wrong', () => {
    issueV1Passport('wrong-digest', (payload) => {
      payload.renderMethod = [{ ...renderMethods.DigitalProductPassport, digestMultibase: OTHER_VALID_DIGEST }];
    }).then((issued) => {
      openVerifyPage(verifyUrl(issued.storageUri, issued.digestMultibase));
      expectVerifiedCredentialRows('DigitalProductPassport', VALID_FROM);
      // innerText holds only what is displayed, so a hidden error cannot pass.
      renderedTemplate()
        .should('be.visible')
        .and(($panel) => {
          expect(($panel[0] as HTMLElement).innerText.trim(), 'displayed panel text').to.eq(DIGEST_ERROR);
        });
      cy.get('[data-testid="rendered-template"]').should('not.contain.text', PRODUCT_NAME);
    });
  });

  it('refuses a passport whose signature was altered', () => {
    cy.request(runnerReachableUri(passport().storageUri)).then((storedResponse) => {
      const envelope = JSON.parse(JSON.stringify(storedResponse.body)) as Record<string, any>;
      const [prefix, jwt] = (envelope.id as string).split(',');
      const [header, payload, signature] = jwt.split('.');
      // A middle character: the last one can carry only padding bits.
      const position = Math.floor(signature.length / 2);
      const altered = signature[position] === 'A' ? 'B' : 'A';
      envelope.id = `${prefix},${header}.${payload}.${signature.slice(0, position)}${altered}${signature.slice(
        position + 1,
      )}`;

      const bucket = config.services.storage.publicBucket;
      // The storage service takes a UUID as the object id.
      const id = crypto.randomUUID();
      // Recorded before the write, so an object stored by a request whose
      // answer is lost, or by a run that dies, is still deleted later.
      cy.task(
        'recordStorageObject',
        `${config.services.storage.publicBaseUrl}/api/${storageApiSegment()}/${bucket}/${id}`,
      );
      cy.request({
        method: 'POST',
        url: `${config.services.storage.publicBaseUrl}/api/${storageApiSegment()}/public`,
        headers: { 'X-API-Key': config.services.storage.apiKey },
        body: { data: envelope, id, bucket },
        log: false,
      }).then((storeResponse) => {
        expect(storeResponse.status).to.be.within(200, 299);
        // The link names an object stored just above under a fresh id, so no
        // earlier page load can have asked the verify endpoint about it.
        openVerifyPage(verifyUrl(storeResponse.body.uri, storeResponse.body.digestMultibase));
        cy.wait('@verify', { timeout: 60000 }).then(({ response }) => {
          expect(response?.statusCode, 'reaches signature verification').to.eq(200);
          expect(response?.body.verified).to.eq(false);
          expect(response?.body.error?.type).to.eq('integrity');
          cy.contains(response?.body.error?.message as string).should('be.visible');
        });
        expectNoTemplateContent();
      });
    });
  });

  it('fails the library status check and shows the revoked outcome on the same link after revocation', function () {
    if (!config.capabilities.statusMutationEnabled) this.skip();
    const revoked = passport();

    cy.request(`/api/v1/credentials/${revoked.credentialId}/status`).then((statusResponse) => {
      const version = statusResponse.body.entries.find((entry: any) => entry.statusPurpose === 'revocation').version;
      cy.request({
        method: 'PUT',
        url: `/api/v1/credentials/${revoked.credentialId}/status/revocation`,
        headers: { 'If-Version': String(version) },
        body: { value: true },
      }).then((revokeResponse) => {
        expect(revokeResponse.status).to.eq(200);
        // The RI's own record of the revocation, independent of what the
        // verify endpoint answers below.
        cy.request(`/api/v1/library/${revoked.credentialId}`).then((libraryResponse) => {
          expect(libraryResponse.status).to.eq(200);
          expect(libraryResponse.body.lifecycle, 'library lifecycle').to.eq('revoked');
        });
        reverify(revoked.credentialId).then((record) => {
          expect(record.verification.state).to.eq('complete');
          expect(record.verification.summary).to.eq('not_conformant');
          // The blocking status failure is the contract under test. Whether
          // proof still reports once status fails is the verifier's choice,
          // so proof is not asserted here.
          expect(record.verification.checks).to.include({ status: 'fail' });
        });
        // Earlier tests open this same link while the passport is still valid.
        // The verify page asks the endpoint on every load, and a reply from
        // before the revocation says verified, so asserting on this reply's
        // body (not only that a request happened) proves the page asked again.
        openVerifyPage(verifyUrl(revoked.storageUri, revoked.digestMultibase));
        cy.wait('@verify', { timeout: 60000 }).then(({ response }) => {
          expect(response?.body.verified).to.eq(false);
          expect(response?.body.error?.type).to.eq('status');
          cy.contains(response?.body.error?.message as string).should('be.visible');
        });
        expectNoTemplateContent();
      });
    });
  });

  describe('Loading the 0.8.0 context', () => {
    let contextPassport: IssuedCredential;

    before(() => {
      issueV1Passport('context-loading').then((issued) => {
        contextPassport = issued;
      });
    });

    it('uses the live context when the vocabulary host answers', () => {
      serveV080Context('liveContext');
      openVerifyPage(verifyUrl(contextPassport.storageUri, contextPassport.digestMultibase));
      cy.wait('@liveContext', { timeout: 60000 });
      renderedTemplate().should('contain.text', PRODUCT_NAME);
      cy.get('@consoleWarn').should('not.have.been.calledWithMatch', FALLBACK_WARNING);
    });

    it('falls back to the bundled context when the vocabulary host refuses', () => {
      cy.intercept({ method: 'GET', url: V080_CONTEXT }, { statusCode: 403, body: 'Forbidden' }).as('refusedContext');
      openVerifyPage(verifyUrl(contextPassport.storageUri, contextPassport.digestMultibase));
      cy.wait('@refusedContext', { timeout: 60000 });
      renderedTemplate().should('contain.text', PRODUCT_NAME);
      cy.get('@consoleWarn').should('have.been.calledWithMatch', FALLBACK_WARNING);
    });
  });
});
