/**
 * UNTP v1 (0.8.0) product passport: issue through the RI, then open it on the
 * verify page and check what the verifier sees.
 *
 * The payload is the upstream battery sample with the run's id, issuer and
 * validity window, plus a render method pointing at the seeded system default
 * template for the 0.8.0 product passport model. The verify page is the only
 * place the real renderer runs, so the template checks live here.
 *
 * Every case that expects a rendering fails on a blank render panel, which is
 * what the page shows when expansion or rendering throws.
 */

import { config, runnerReachableUri, runTag } from '../../../support/config';
import { decodeStoredCredential } from '../../../support/stored-credential';
import { readV070CredentialPayload } from '../../../support/v0.7-credential-payload';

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

type IssuedPassport = { credentialId: string; storageUri: string; digestMultibase: string };
type RenderMethod = Record<string, unknown>;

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
function expectVerifiedCredentialRows(validFrom: string) {
  cy.contains('li', 'Type', { timeout: 60000 }).should('be.visible').and('contain.text', 'DigitalProductPassport');
  cy.contains('li', 'Valid from').should('be.visible').and('contain.text', validFrom.slice(0, 10));
}

function expectNoTemplateContent() {
  cy.get('[data-testid="rendered-template"]').should('not.exist');
  cy.contains(PRODUCT_NAME).should('not.exist');
}

describe('UNTP v1 product passport issue, verify and render', { testIsolation: false }, () => {
  const RUN_ID = runTag();
  const VALID_FROM = new Date().toISOString();
  const VALID_UNTIL = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString();
  let defaultDidValue: string;
  let renderMethod: RenderMethod;
  let passport: IssuedPassport;

  // The Cypress browser runs on the test runner, outside the stack's network
  // and DNS, so without this every render would fetch the context from the
  // public vocabulary host. The tests about loading the context register
  // their own answer, which takes precedence over this one.
  beforeEach(() => {
    serveV080Context();
  });

  function issueV1Passport(caseName: string, adjust?: (payload: Record<string, any>) => void) {
    return readV070CredentialPayload({
      version: '0.8.0',
      templateDir: 'digital_product_passport',
      credentialId: `urn:uuid:e2e-v080-dpp-${caseName}-${RUN_ID}`,
      issuerDid: defaultDidValue,
      issuerName: `E2E issuer ${RUN_ID}`,
      validFrom: VALID_FROM,
      validUntil: VALID_UNTIL,
    }).then((credentialPayload) => {
      credentialPayload.renderMethod = [renderMethod];
      adjust?.(credentialPayload);
      return cy
        .request({
          method: 'POST',
          url: '/api/v1/credentials',
          body: {
            credentialPayload,
            credentialType: 'DigitalProductPassport',
            version: '0.8.0',
            statusPurposes: ['revocation'],
            storageOptions: { encrypt: false },
          },
        })
        .then((issueResponse) => {
          expect(issueResponse.status).to.eq(201);
          const credentialId = issueResponse.body.credentialId as string;
          return cy.request(`/api/v1/library/${credentialId}`).then((libraryResponse) => {
            expect(libraryResponse.status).to.eq(200);
            const issued: IssuedPassport = {
              credentialId,
              storageUri: libraryResponse.body.storageUri as string,
              digestMultibase: libraryResponse.body.digestMultibase as string,
            };
            return issued;
          });
        });
    });
  }

  before(function () {
    cy.apiLogin();

    cy.request('/api/v1/dids').then((response) => {
      const defaultDid = (response.body.data as Array<{ did: string; isDefault: boolean }>).find((d) => d.isDefault);
      expect(defaultDid, 'A default DID must be configured for the tenant').to.exist;
      defaultDidValue = defaultDid!.did;
    });

    cy.request('/api/v1/data-models?credentialType=DigitalProductPassport&version=0.8.0&isExtension=false').then(
      (modelsResponse) => {
        expect(modelsResponse.status).to.eq(200);
        const models = modelsResponse.body.data as Array<{ id: string; version: string }>;
        expect(models, 'one system 0.8.0 product passport model').to.have.length(1);
        cy.request(`/api/v1/render-templates?dataModelId=${models[0].id}`).then((templatesResponse) => {
          expect(templatesResponse.status).to.eq(200);
          const defaults = (templatesResponse.body.data as Array<Record<string, any>>).filter((t) => t.isDefault);
          expect(defaults, 'one default template for the 0.8.0 model').to.have.length(1);
          const template = defaults[0];
          expect(template.renderMethodType).to.eq('RenderTemplate2024');
          expect(template.storageUrl)
            .to.be.a('string')
            .and.match(/^https?:\/\//);
          expect(template.digestMultibase).to.be.a('string').and.not.be.empty;
          renderMethod = {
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

  // Deletes the storage objects recorded in the run state, and fails this
  // hook naming any delete the storage service refused.
  after(() => {
    cy.task('retireStorageObjects');
  });

  it('issues a v1 passport that lists the 0.8.0 context', () => {
    issueV1Passport('positive').then((issued) => {
      passport = issued;
      cy.request(runnerReachableUri(issued.storageUri)).then((storedResponse) => {
        const credential = decodeStoredCredential(storedResponse.body);
        expect(credential['@context']).to.include(V080_CONTEXT);
      });
    });
  });

  it('verifies and renders the passport with the v1 template', () => {
    openVerifyPage(verifyUrl(passport.storageUri, passport.digestMultibase));
    expectVerifiedCredentialRows(VALID_FROM);

    renderedTemplate().within(() => {
      cy.contains(PRODUCT_NAME).should('be.visible');
      cy.contains(/\b150\s*Ah\b/).should('be.visible');
      cy.contains('p.performance-item', 'Product Carbon Footprint:')
        .should('be.visible')
        .and('have.text', CARBON_FOOTPRINT_LINE);
      cy.contains('p.performance-item', 'Supplier Due Diligence Coverage:')
        .should('be.visible')
        .and('have.text', DUE_DILIGENCE_LINE);
      // The sample's recycled fraction for graphite is 0; anchored so that
      // "Recycled 0.5" cannot pass.
      cy.contains('article', 'Graphite (anode material)')
        .contains('p.composition-tag-item', /^Recycled 0$/)
        .should('be.visible');
      cy.get(`a[href="${FACILITY_URL}"]`).should('be.visible').and('contain.text', FACILITY_NAME);
    });
  });

  it('shows a DID party as text, not as a link', () => {
    openVerifyPage(verifyUrl(passport.storageUri, passport.digestMultibase));
    renderedTemplate().within(() => {
      cy.get(`a.untp-id-link[href="${PARTY_DID}"]`)
        .should('exist')
        .and('not.be.visible')
        .then(($anchor) => {
          $anchor[0].focus();
          expect($anchor[0].ownerDocument.activeElement, 'hidden DID anchor takes focus').not.to.eq($anchor[0]);
        });
      cy.contains('.untp-id-text', PARTY_DID).should('be.visible');
      cy.get(`a[href="${FACILITY_URL}"]`).should('be.visible');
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
      expectVerifiedCredentialRows(VALID_FROM);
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
      payload.renderMethod = [{ ...renderMethod, digestMultibase: OTHER_VALID_DIGEST }];
    }).then((issued) => {
      openVerifyPage(verifyUrl(issued.storageUri, issued.digestMultibase));
      expectVerifiedCredentialRows(VALID_FROM);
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
    cy.request(runnerReachableUri(passport.storageUri)).then((storedResponse) => {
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

  it('shows the revoked outcome on the same link after revocation', function () {
    if (!config.capabilities.statusMutationEnabled) this.skip();

    cy.request(`/api/v1/credentials/${passport.credentialId}/status`).then((statusResponse) => {
      const version = statusResponse.body.entries.find((entry: any) => entry.statusPurpose === 'revocation').version;
      cy.request({
        method: 'PUT',
        url: `/api/v1/credentials/${passport.credentialId}/status/revocation`,
        headers: { 'If-Version': String(version) },
        body: { value: true },
      }).then((revokeResponse) => {
        expect(revokeResponse.status).to.eq(200);
        // The RI's own record of the revocation, independent of what the
        // verify endpoint answers below.
        cy.request(`/api/v1/library/${passport.credentialId}`).then((libraryResponse) => {
          expect(libraryResponse.status).to.eq(200);
          expect(libraryResponse.body.lifecycle, 'library lifecycle').to.eq('revoked');
        });
        // Earlier tests open this same link while the passport is still valid.
        // The verify page asks the endpoint on every load, and a reply from
        // before the revocation says verified, so asserting on this reply's
        // body (not only that a request happened) proves the page asked again.
        openVerifyPage(verifyUrl(passport.storageUri, passport.digestMultibase));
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
    let fallbackPassport: IssuedPassport;

    before(() => {
      issueV1Passport('context-loading').then((issued) => {
        fallbackPassport = issued;
      });
    });

    it('uses the live context when the vocabulary host answers', () => {
      serveV080Context('liveContext');
      openVerifyPage(verifyUrl(fallbackPassport.storageUri, fallbackPassport.digestMultibase));
      cy.wait('@liveContext', { timeout: 60000 });
      renderedTemplate().should('contain.text', PRODUCT_NAME);
      cy.get('@consoleWarn').should('not.have.been.calledWithMatch', FALLBACK_WARNING);
    });

    it('falls back to the bundled context when the vocabulary host refuses', () => {
      cy.intercept({ method: 'GET', url: V080_CONTEXT }, { statusCode: 403, body: 'Forbidden' }).as('refusedContext');
      openVerifyPage(verifyUrl(fallbackPassport.storageUri, fallbackPassport.digestMultibase));
      cy.wait('@refusedContext', { timeout: 60000 });
      renderedTemplate().should('contain.text', PRODUCT_NAME);
      cy.get('@consoleWarn').should('have.been.calledWithMatch', FALLBACK_WARNING);
    });
  });
});
