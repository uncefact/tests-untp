jest.mock('@/lib/api/logger');

import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { sanitiseTemplate } from './sanitise-template';

/**
 * Renders the bundled v0.8.0 conformity credential template the way the verify
 * page does and asserts on what a reader of the credential sees. The template
 * goes through the sanitiser that template upload applies, then
 * `@uncefact/vckit-renderer`'s own Handlebars dependency compiles it with no
 * helpers registered, and the page inserts the output into a div. Handlebars
 * is resolved from that package so the engine here is the one the product uses.
 *
 * The v0.8.0 template is the v0.7.0 conformity template with only the changes
 * UNTP v1 forces, so the structure asserted here is the v0.7.0 one.
 */
type Handlebars = { compile: (template: string) => (data: unknown) => string };
const handlebars = jest.requireActual<Handlebars>(
  require.resolve('handlebars', { paths: [dirname(require.resolve('@uncefact/vckit-renderer'))] }),
);

const templateDir = join(__dirname, '../../templates/v0.8.0/digital_conformity_credential');
const sanitised = sanitiseTemplate(readFileSync(join(templateDir, 'template.hbs'), 'utf8'));
const template = handlebars.compile(sanitised);

type Credential = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fresh copy of the shipped example data for one case to change. */
function exampleCredential(): Credential {
  return JSON.parse(readFileSync(join(templateDir, 'example-data.json'), 'utf8'));
}

/** The example reduced to the fields the v0.8.0 schema requires, with no assessments and no coverage. */
function minimalCredential(): Credential {
  const example = exampleCredential();
  const subject = example.credentialSubject;
  return {
    '@context': example['@context'],
    id: example.id,
    issuer: { id: example.issuer.id, name: example.issuer.name },
    validFrom: example.validFrom,
    name: example.name,
    credentialSubject: {
      type: subject.type,
      id: subject.id,
      name: subject.name,
      assessorLevel: subject.assessorLevel,
      assessmentLevel: subject.assessmentLevel,
      evidenceSelection: subject.evidenceSelection,
      attestationType: subject.attestationType,
      issuedToParty: { id: subject.issuedToParty.id, name: subject.issuedToParty.name },
    },
  };
}

/** Renders the credential into a div attached to the document, as the verify page does. */
function render(credential: Credential): { html: string; root: HTMLElement } {
  const html = template(credential);
  document.body.innerHTML = '';
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.appendChild(root);
  return { html, root };
}

const text = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** The text a reader sees: the element's text without the parts the stylesheet hides, such as the `<style>` block. */
function visibleText(element: Element): string {
  const collect = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (node.nodeType !== Node.ELEMENT_NODE || getComputedStyle(node as Element).display === 'none') return '';
    return [...node.childNodes].map(collect).join('');
  };
  return collect(element).replace(/\s+/g, ' ').trim();
}

/** The headings a reader sees, in document order, at every level. */
const headings = (root: Element) => [...root.querySelectorAll('h1, h2, h3, h4')].map(text);

/** Each label and value in the dark header, as the reader sees them: `Label: value`. */
const headerRows = (root: HTMLElement) =>
  [...root.querySelectorAll('.credential-header .credential-info')].map((info) => {
    const [label, ...values] = [...info.children];
    return `${text(label)} ${values.map(text).join(' | ')}`;
  });

/** The assessment card whose title reads `name`. */
function assessment(root: HTMLElement, name: string): Element {
  const card = [...root.querySelectorAll('article.assessment-card')].find(
    (item) => text(item.querySelector('.assessment-topic')) === name,
  );
  if (!card) throw new Error(`No assessment named ${name}`);
  return card;
}

/** The sub-section of a card whose heading reads `title`, or undefined when the card has none. */
const cardSection = (card: Element, title: string) =>
  [...card.querySelectorAll('section')].find((section) => text(section.querySelector('h4')) === title);

/** The rows of a card's "Assessed performance" section, each as `label: value`. */
const performanceRows = (card: Element) =>
  [...(cardSection(card, 'Assessed performance')?.querySelectorAll('.data-row-alt') ?? [])].map((row) =>
    [...row.children]
      .map(text)
      .filter((part) => part !== '')
      .join(': '),
  );

const topicTags = (card: Element) => [...card.querySelectorAll('.conformity-topic-tag')].map(text);

const WATER = 'Process Water Stewardship Assessment (SCSA Criterion 4.2)';
const CHEMICAL = 'Electrolyte and Reagent Handling Assessment (SCSA Criterion 6.1)';
const PROFILE = 'Responsible Cathode Production Profile Assessment (SCSA v1.0)';

describe('v0.8.0 digital conformity credential template', () => {
  describe('the shipped example data', () => {
    it('shows the v0.7.0 header with its labels, the coverage in place of the conformity scheme, and the evidence links', () => {
      const { html, root } = render(exampleCredential());

      expect(html).not.toContain('[object Object]');
      expect(html).not.toContain('{{');
      expect(text(root.querySelector('.credential-label'))).toBe('CONFORMITY CREDENTIAL');
      expect(text(root.querySelector('h1'))).toBe(
        'SCSA Responsible Cathode Production Certificate — Sample Copper Refinery',
      );
      expect(headerRows(root)).toEqual([
        'Issued to: Sample Copper Refinery Co. Ltd',
        'Level of independent assurance: third-party',
        'Type of authority endorsement: scheme-derived',
        'Attestation type: certification',
        'Coverage: Sample Copper Sustainability Alliance (SCSA) (scheme)',
      ]);
      expect(root.querySelector('.credential-info a')!.getAttribute('href')).toBe(
        'did:web:sample-refinery.example.com',
      );
      expect(
        [...root.querySelectorAll('a.evidence-links')].map((link) => [text(link), link.getAttribute('href')]),
      ).toEqual([
        ['Auditable Evidence', 'https://sample-scsa-cab.example.com/reports/SCSA-CATH-2025-003-full.pdf'],
        ['Printable Certificate', 'https://sample-scsa.example.org/participants/sample-copper-refinery'],
      ]);
    });

    it('shows nothing above the header', () => {
      const { root } = render(exampleCredential());

      expect(visibleText(root).startsWith('CONFORMITY CREDENTIAL SCSA Responsible Cathode Production')).toBe(true);
    });

    it('shows the v0.7.0 sections in order with no empty heading', () => {
      const { root } = render(exampleCredential());

      expect(headings(root)).toEqual([
        'SCSA Responsible Cathode Production Certificate — Sample Copper Refinery',
        'Assessments',
        WATER,
        'Assessed performance',
        'Assessment Criteria',
        'Assessed facilities',
        'Assessed organisation',
        'Other details',
        CHEMICAL,
        'Assessed performance',
        'Assessment Criteria',
        'Assessed facilities',
        'Assessed organisation',
        'Other details',
        PROFILE,
        'Assessed performance',
        'Assessment Criteria',
        'Assessed organisation',
        'Other details',
        'Issuing details',
      ]);
      for (const section of root.querySelectorAll('section')) {
        const heading = text(section.querySelector('h2, h4'));
        const body = text(section).slice(heading.length).trim();
        if (section.querySelector('h2, h4')) expect({ heading, body: body !== '' }).toEqual({ heading, body: true });
      }
    });

    it('shows each assessment with its topics, outcome, criteria, subjects and date', () => {
      const { root } = render(exampleCredential());

      const water = assessment(root, WATER);
      expect(topicTags(water)).toEqual(['Water Conservation']);
      expect(performanceRows(water)).toEqual(['Water Intensity: 1.8 LTR', 'Determination: pass']);
      expect([...water.querySelectorAll('.criteria-name')].map(text)).toEqual([
        'Process Water Stewardship — SCSA Criterion 4.2',
      ]);
      expect(water.querySelector('.criteria-link a')!.getAttribute('href')).toBe(
        'https://sample-scsa.example.org/profiles/responsible-cathode-production/v1.0/criterion/4.2',
      );
      expect(text(water.querySelector('.facility-name'))).toBe('Sample Copper Refinery');
      expect(text(cardSection(water, 'Assessed organisation')!.querySelector('.product-name'))).toBe(
        'Sample Copper Refinery Co. Ltd',
      );
      expect(text(cardSection(water, 'Other details'))).toBe('Other details Assessed 2025-02-20');

      const chemical = assessment(root, CHEMICAL);
      expect(topicTags(chemical)).toEqual(['Chemical Safety']);
      expect(performanceRows(chemical)).toEqual([
        'Determination: pass',
        'Finding: No loss-of-containment or reportable exposure events during the assessment period; electrolyte and reagent handling procedures were followed and records were complete.',
      ]);

      const profile = assessment(root, PROFILE);
      expect(topicTags(profile)).toEqual(['Water Conservation', 'Chemical Safety']);
      expect(performanceRows(profile)).toEqual(['Score: fully-meets · rank 3', 'Determination: pass']);
      expect([...profile.querySelectorAll('.criteria-name')].map(text)).toEqual([
        'SCSA Responsible Cathode Production Standard v1.0',
      ]);
    });

    it('shows the trustmark with its name and description', () => {
      const { root } = render(exampleCredential());

      const trustmark = root.querySelector('.issuer-endorsement-section img')!;
      expect(trustmark.getAttribute('src')).toBe('data:image/png;base64,c2NzYS12ZXJpZmllZC1jYXRob2Rl');
      expect(trustmark.getAttribute('alt')).toBe('SCSA Verified Cathode');
      expect(text(trustmark.closest('section'))).toBe(
        'SCSA Verified Cathode — The Sample Copper Sustainability Alliance mark for verified responsible cathode production.',
      );
    });

    it('shows the issuing details', () => {
      const { root } = render(exampleCredential());

      const rows = [...root.querySelectorAll('.issuing-details-content .data-row-alt')].map((row) =>
        [...row.children].map(text).join(': '),
      );
      expect(rows).toEqual([
        'Issued by: Sample SCSA-Recognised Assessment Firm',
        'Valid from: 2025-03-01T00:00:00Z',
        'Valid until: 2027-03-01T00:00:00Z',
      ]);
    });
  });

  describe('a credential with only the required fields', () => {
    it('shows the header and issuing details and no empty section or heading', () => {
      const { html, root } = render(minimalCredential());

      expect(html).not.toContain('[object Object]');
      expect(headings(root)).toEqual([
        'SCSA Responsible Cathode Production Certificate — Sample Copper Refinery',
        'Issuing details',
      ]);
      expect(headerRows(root)).toEqual([
        'Issued to: Sample Copper Refinery Co. Ltd',
        'Level of independent assurance: third-party',
        'Type of authority endorsement: scheme-derived',
        'Attestation type: certification',
      ]);
      expect(root.querySelectorAll('article, img, a.evidence-links, .issuer-endorsement-section')).toHaveLength(0);
    });
  });

  describe('coverage', () => {
    it('lists each covered item as a link by name, with its coverage type where the item has one', () => {
      const credential = exampleCredential();
      credential.credentialSubject.coverage = [
        {
          coverageType: 'scheme',
          id: 'https://sample-scsa.example.org',
          name: 'Sample Copper Sustainability Alliance (SCSA)',
        },
        { coverageType: 'standard', id: 'https://standards.example.org/iso-14046', name: 'ISO 14046 Water footprint' },
        { id: 'https://regulation.example.gov/water-act', name: 'Water Act 2007' },
      ];

      const { root } = render(credential);

      expect(headerRows(root)).toContain(
        'Coverage: Sample Copper Sustainability Alliance (SCSA) (scheme) | ISO 14046 Water footprint (standard) | Water Act 2007',
      );
      const coverage = [...root.querySelectorAll('.credential-info')].find((info) =>
        text(info).startsWith('Coverage'),
      )!;
      expect([...coverage.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
        'https://sample-scsa.example.org',
        'https://standards.example.org/iso-14046',
        'https://regulation.example.gov/water-act',
      ]);
    });

    it('shows no conformity scheme, profile or profile score from the v0.7.0 fields', () => {
      const credential = exampleCredential();
      Object.assign(credential.credentialSubject, {
        referenceScheme: { id: 'https://old.example.org/scheme', name: 'Old scheme' },
        referenceProfile: { id: 'https://old.example.org/profile', name: 'Old profile' },
        profileScore: { code: 'old-score', rank: 1 },
      });

      expect(visibleText(render(credential).root)).not.toMatch(/Old scheme|Old profile|old-score/);
    });
  });

  describe('conformity topics', () => {
    it('shows the topics of every criterion under the assessment title', () => {
      const credential = exampleCredential();
      credential.credentialSubject.conformityAssessment[0].assessmentCriteria.push({
        type: ['Criterion'],
        criteriaType: 'published-standard',
        id: 'https://standards.example.org/iso-45001/clause-8',
        name: 'ISO 45001 clause 8 Operational control',
        conformityTopic: [{ id: 'https://example.org/topics/occupational-safety', name: 'Occupational Safety' }],
      });

      const card = assessment(render(credential).root, WATER);

      expect(topicTags(card)).toEqual(['Water Conservation', 'Occupational Safety']);
      expect([...card.querySelectorAll('.criteria-name')].map(text)).toEqual([
        'Process Water Stewardship — SCSA Criterion 4.2',
        'ISO 45001 clause 8 Operational control',
      ]);
    });
  });

  describe('assessed performance', () => {
    it('shows each part the issuer gives as its own row, in order', () => {
      const credential = exampleCredential();
      credential.credentialSubject.conformityAssessment[0].assessedPerformance = [
        { determination: 'fail' },
        { score: { code: 'AA' } },
        { qualitativeFinding: 'Records were incomplete for March.' },
        {
          metric: { id: 'https://example.org/m/w', name: 'Water Intensity' },
          measure: { value: 1.8, unit: 'LTR' },
          score: { code: 'B', rank: 2 },
          determination: 'conditional',
          qualitativeFinding: 'Close to the threshold.',
        },
        { metric: { id: 'https://example.org/m/ph', name: 'Effluent pH' } },
      ];

      expect(performanceRows(assessment(render(credential).root, WATER))).toEqual([
        'Determination: fail',
        'Score: AA',
        'Finding: Records were incomplete for March.',
        'Water Intensity: 1.8 LTR',
        'Score: B · rank 2',
        'Determination: conditional',
        'Finding: Close to the threshold.',
        'Effluent pH',
      ]);
    });

    it('shows a zero measure, and hides a zero rank as the v0.7.0 profile score did', () => {
      const credential = exampleCredential();
      credential.credentialSubject.conformityAssessment[0].assessedPerformance = [
        {
          metric: { id: 'https://example.org/m/spills', name: 'Spills' },
          measure: { value: 0, unit: 'C62' },
          score: { code: 'none', rank: 0 },
        },
      ];

      expect(performanceRows(assessment(render(credential).root, WATER))).toEqual(['Spills: 0 C62', 'Score: none']);
    });
  });

  it('leaves out the other details heading when the assessment has no date', () => {
    const credential = exampleCredential();
    delete credential.credentialSubject.conformityAssessment[0].assessmentDate;

    const { root } = render(credential);

    expect(cardSection(assessment(root, WATER), 'Other details')).toBeUndefined();
    expect(text(cardSection(assessment(root, CHEMICAL), 'Other details'))).toBe('Other details Assessed 2025-02-20');
  });

  describe('issuer endorsement', () => {
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

    it('shows each authority endorsement, and the endorsement type where an endorsement has no name', () => {
      const credential = exampleCredential();
      credential.credentialSubject.authorityEndorsement = [
        {
          endorsementType: 'authority-globalmra',
          name: 'Accreditation to ISO/IEC 17065',
          grantingAuthority: { id: 'https://accreditation.example.org', name: 'Sample National Accreditation Body' },
          authorityEvidence: {
            linkURL: 'https://accreditation.example.org/certs/123',
            linkName: 'Accreditation certificate 123',
          },
          trustmark: { name: 'Accredited mark', imageData: PNG, mediaType: 'image/png' },
        },
        {
          endorsementType: 'authority-mandate',
          authorityEvidence: { linkURL: 'https://gov.example.org/mandate/9', linkName: 'Government mandate 9' },
        },
      ];

      const { root } = render(credential);

      const section = [...root.querySelectorAll('section')].find(
        (item) => text(item.querySelector('h2')) === 'Issuer endorsement',
      )!;
      const [full, bare] = [...section.querySelectorAll('.accreditation-item')];
      expect(text(full.querySelector('.accreditation-details'))).toBe(
        'Accreditation to ISO/IEC 17065 — accredited by Sample National Accreditation Body .',
      );
      expect(full.querySelector('.accreditation-details a')!.getAttribute('href')).toBe(
        'https://accreditation.example.org',
      );
      expect(full.querySelector('img')!.getAttribute('src')).toBe(`data:image/png;base64,${PNG}`);
      const evidence = full.querySelector(':scope > a')!;
      expect([text(evidence), evidence.getAttribute('href')]).toEqual([
        'Accreditation certificate 123',
        'https://accreditation.example.org/certs/123',
      ]);

      expect(text(bare.querySelector('.accreditation-details'))).toBe('authority-mandate .');
      expect(bare.querySelector('img')).toBeNull();
      expect(text(bare.querySelector(':scope > a'))).toBe('Government mandate 9');
    });

    it('shows no endorsement section for the v0.7.0 authorisation field', () => {
      const credential = exampleCredential();
      credential.credentialSubject.authorisation = [
        {
          name: 'Old accreditation',
          issuingAuthority: { id: 'https://old.example.org', name: 'Old authority' },
        },
      ];

      const { root } = render(credential);

      expect(headings(root)).not.toContain('Issuer endorsement');
      expect(visibleText(root)).not.toContain('Old accreditation');
    });
  });
});
