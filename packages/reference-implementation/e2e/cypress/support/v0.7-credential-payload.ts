export type UntpSampleVersion = '0.7.0' | '0.8.0';

export type V070CredentialPayloadOptions = {
  templateDir: string;
  credentialId: string;
  credentialName?: string;
  issuerDid: string;
  issuerName?: string;
  validFrom: string;
  validUntil: string;
  /** UNTP version of the canonical example to read. Defaults to `0.7.0`. */
  version?: UntpSampleVersion;
};

// The 0.8.0 samples are the upstream instances from the specification
// repository, reformatted by the repository formatter with their content
// unchanged, so they are kept apart from the render templates. Each keeps
// its upstream file name, from artefacts/samples/v0.8.0/ (dpp, dfr and dcc)
// in https://opensource.unicc.org/un/unece/uncefact/spec-untp at commit
// 4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300, the commit the 0.8.0 bundle in
// untp-utils is pinned to.
const V080_SAMPLES: Record<string, string> = {
  digital_product_passport: 'cypress/fixtures/untp-v0.8.0/DigitalProductPassport_battery_instance.json',
  digital_facility_record: 'cypress/fixtures/untp-v0.8.0/DigitalFacilityRecord_battery_instance.json',
  digital_conformity_credential: 'cypress/fixtures/untp-v0.8.0/ConformityCredential_cathode_scheme_instance.json',
};

function samplePath(version: UntpSampleVersion, templateDir: string): string {
  if (version === '0.7.0') return `../src/templates/v0.7.0/${templateDir}/example-data.json`;
  const path = V080_SAMPLES[templateDir];
  if (!path) throw new Error(`No UNTP ${version} sample is held for ${templateDir}`);
  return path;
}

/** Reads a canonical UNTP example and applies the fields owned by the test run. */
export function readV070CredentialPayload(
  options: V070CredentialPayloadOptions,
): Cypress.Chainable<Record<string, any>> {
  return cy.readFile(samplePath(options.version ?? '0.7.0', options.templateDir)).then((source) => {
    const credentialPayload = JSON.parse(JSON.stringify(source)) as Record<string, any>;
    credentialPayload.id = options.credentialId;
    if (options.credentialName !== undefined) credentialPayload.name = options.credentialName;
    credentialPayload.issuer.id = options.issuerDid;
    if (options.issuerName !== undefined) credentialPayload.issuer.name = options.issuerName;
    credentialPayload.validFrom = options.validFrom;
    credentialPayload.validUntil = options.validUntil;
    return credentialPayload;
  });
}
