jest.mock('@/lib/api/logger');

import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { sanitiseTemplate } from './sanitise-template';

/**
 * Renders the bundled v0.8.0 facility record template the way an uploaded
 * template is stored and shown, and asserts on what a reader of the record
 * sees. Upload stores the template after `sanitiseTemplate`; the verify page
 * renders it through `@uncefact/vckit-renderer`, which compiles it with its own
 * Handlebars dependency, with no helpers registered, and inserts the output
 * into a div. Handlebars is resolved from that package so the engine here is
 * the one the product uses.
 *
 * The v0.8.0 template is the v0.7.0 facility record template with only the
 * changes UNTP v1 forces, so the labels and sections asserted here are the
 * v0.7.0 ones.
 */
type Handlebars = { compile: (template: string) => (data: unknown) => string };
const handlebars = jest.requireActual<Handlebars>(
  require.resolve('handlebars', { paths: [dirname(require.resolve('@uncefact/vckit-renderer'))] }),
);

const templateDir = join(__dirname, '../../templates/v0.8.0/digital_facility_record');
const sanitised = sanitiseTemplate(readFileSync(join(templateDir, 'template.hbs'), 'utf8'));
const template = handlebars.compile(sanitised);

type FacilityRecord = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fresh copy of the shipped example data for one case to change. */
function exampleRecord(): FacilityRecord {
  return JSON.parse(readFileSync(join(templateDir, 'example-data.json'), 'utf8'));
}

/** Renders the record into a div attached to the document, as the verify page does. */
function render(record: FacilityRecord): { html: string; root: HTMLElement } {
  const html = template(record);
  document.body.innerHTML = '';
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.appendChild(root);
  return { html, root };
}

const text = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/**
 * Whether the element and every ancestor are displayed under the template's own stylesheet.
 *
 * The simulated DOM applies the stylesheet's rules in source order without weighing selector
 * specificity, so the visibility checks here do not replace looking at the page in a browser.
 */
function isShown(element: Element): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (getComputedStyle(current).display === 'none') return false;
  }
  return true;
}

/** The text a reader sees: the element's text without the parts the stylesheet hides. */
function visibleText(element: Element): string {
  const collect = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (node.nodeType !== Node.ELEMENT_NODE || getComputedStyle(node as Element).display === 'none') return '';
    return [...node.childNodes].map(collect).join('');
  };
  return isShown(element) ? collect(element).replace(/\s+/g, ' ').trim() : '';
}

/** The titles of the section headings below the facility header, in order. */
const headings = (root: HTMLElement) => [...root.querySelectorAll('h2')].map(text);

/** The section whose heading reads `title`. */
function section(root: HTMLElement, title: string): Element {
  const heading = [...root.querySelectorAll('h2')].find((item) => text(item) === title);
  if (!heading) throw new Error(`No section titled ${title}`);
  return heading.closest('section')!;
}

/** The facility details panel under the header. */
const facilityDetails = (root: HTMLElement) => root.querySelector('.facility-details-section')!;

/** The labels of the rows in the facility details panel, as written in the record (the stylesheet capitalises the first letter). */
const facilityLabels = (root: HTMLElement) =>
  [...facilityDetails(root).querySelectorAll('.grid-row > .label')].map(text);

/** The value cell of the facility details row whose label reads `label`. */
function facilityRow(root: HTMLElement, label: string): Element {
  const row = [...facilityDetails(root).querySelectorAll('.grid-row')].find(
    (item) => text(item.querySelector('.label')) === label,
  );
  if (!row) throw new Error(`No row labelled ${label}`);
  return row.querySelector('.grid-value')!;
}

/** The labels and values of the issuing details rows. */
function issuingRows(root: HTMLElement): Array<[string, string]> {
  return [...section(root, 'Issuing details').querySelectorAll('.grid-row-alt')].map((row) => [
    text(row.querySelector('.label-alt')),
    text(row.children[1]),
  ]);
}

/** The material card whose name reads `name`. */
function materialCard(root: HTMLElement, name: string): Element {
  const card = [...root.querySelectorAll('.material-item')].find(
    (item) => text(item.querySelector('.material-name')) === name,
  );
  if (!card) throw new Error(`No material named ${name}`);
  return card;
}

/** The claim card whose name reads `claimName`. */
function claimCard(root: HTMLElement, claimName: string): Element {
  const claim = [...root.querySelectorAll('.conformity-card')].find(
    (card) => text(card.querySelector('.claim-name')) === claimName,
  );
  if (!claim) throw new Error(`No claim named ${claimName}`);
  return claim;
}

/** A record holding only what the 0.8.0 schema requires, plus the subject type. */
function requiredOnlyRecord(): FacilityRecord {
  const example = exampleRecord();
  return {
    type: example.type,
    '@context': example['@context'],
    id: example.id,
    issuer: { type: ['Party'], id: example.issuer.id, name: example.issuer.name },
    validFrom: example.validFrom,
    name: example.name,
    credentialSubject: {
      type: ['Facility'],
      id: 'https://facility-register.example.com/fac-003',
      name: 'Sample Battery Factory',
      countryOfOperation: { countryCode: 'DE' },
    },
  };
}

const optionalHeadings = ['Material Usage', 'Performance Claims', 'Related Documents'];

describe('v0.8.0 digital facility record template', () => {
  describe('the shipped example data', () => {
    it('shows the facility header and detail rows in the v0.7.0 order, with no object or template text printed', () => {
      const { html, root } = render(exampleRecord());

      expect(html).not.toContain('[object Object]');
      expect(html).not.toMatch(/\{\{|\}\}/);
      // The sanitiser drops head-only tags such as <title> but keeps their text, which would show above the header.
      expect(visibleText(root)).toMatch(/^FACILITY RECORD Sample Battery Factory Li-ion battery cell/);
      expect(text(root.querySelector('h1'))).toBe('Sample Battery Factory');
      expect(facilityLabels(root)).toEqual([
        'owner',
        'Registered ID',
        'Country',
        'Address',
        'Geolocation',
        'Processes',
      ]);
      expect(text(facilityRow(root, 'owner'))).toBe('Sample Battery Mfg GmbH');
      expect(text(facilityRow(root, 'Registered ID'))).toBe('fac-003');
      expect(text(facilityRow(root, 'Country'))).toBe('Germany (DE)');
      expect(text(facilityRow(root, 'Address'))).toBe('Industriestrasse 42, Salzgitter, Lower Saxony 38239');
      expect(text(facilityRow(root, 'Geolocation'))).toBe('Show on map');
    });

    it('links each process category to its identifier scheme, read from idScheme', () => {
      const { root } = render(exampleRecord());

      const link = facilityRow(root, 'Processes').querySelector('a')!;
      expect(text(link)).toBe('Primary cells and primary batteries');
      expect(link.getAttribute('href')).toBe('https://unstats.un.org/unsd/classifications/Econ/cpc/');
    });

    it('links the address to the plus code and the map link to the coordinates', () => {
      const { root } = render(exampleRecord());

      expect(facilityRow(root, 'Address').querySelector('a')!.getAttribute('href')).toBe(
        'https://plus.codes/9F4FXR22+22',
      );
      expect(facilityRow(root, 'Geolocation').querySelector('a')!.getAttribute('href')).toBe(
        'https://www.google.com/maps?q=52.15,10.33',
      );
    });

    it('shows the materials consumed with the reporting period', () => {
      const { root } = render(exampleRecord());

      expect(text(section(root, 'Material Usage').querySelector('.period-info'))).toBe(
        'Period: 2024-01-01 — 2024-12-31 · Calendar year 2024 reporting period.',
      );
      const copper = materialCard(root, 'Copper cathode');
      expect(text(copper.querySelector('.material-type'))).toBe('Unwrought copper');
      expect(text(copper.querySelector('.material-mass'))).toBe('3200000 KGM');
      expect(text(copper.querySelector('.material-country'))).toBe('JP');
      expect([...copper.querySelectorAll('.material-tag')].map(text)).toEqual(['Recycled 0.12', 'Hazard No']);
    });

    it('shows each claim with the conformity topic its criterion carries, its performance, period, date and criterion', () => {
      const { root } = render(exampleRecord());

      const claim = claimCard(root, 'Renewable Energy Percentage');
      const details = [...claim.querySelectorAll('.regulation-details')].map(text);
      expect(details).toEqual([
        'Share of electricity from renewable sources at the Sample Battery Factory for 2024.',
        'Claim date: 2025-03-01',
      ]);
      expect([...claim.querySelectorAll('.conformity-topic-tag')].map(text)).toEqual(['Renewable Energy Use']);
      expect([...claim.querySelectorAll('.metric-value')].map(text)).toEqual(['Renewable Energy Percentage: 85 P1']);
      expect(text(claim.querySelector('.period-info'))).toBe('Period: 2024-01-01 — 2024-12-31');
      const criterion = [...claim.querySelectorAll('a')].find(
        (a) => text(a) === 'Renewable Energy Procurement (RBA Code of Conduct Section C.2)',
      )!;
      expect(criterion.getAttribute('href')).toBe(
        'https://sample-scheme.responsiblebusiness.org/criteria/renewable-energy/v8',
      );
    });

    it('reads the conformity topic from the criterion, not from the claim', () => {
      const record = exampleRecord();
      const [claim] = record.credentialSubject.performanceClaim;
      claim.conformityTopic = [{ id: 'https://example.com/topic/claim-level', name: 'Claim level topic' }];

      const { root } = render(record);

      expect([...claimCard(root, claim.name).querySelectorAll('.conformity-topic-tag')].map(text)).toEqual([
        'Greenhouse Gas Emissions',
      ]);
    });

    it('lists the related documents as links', () => {
      const { root } = render(exampleRecord());

      const documents = [...section(root, 'Related Documents').querySelectorAll('a.doc-link')];
      expect(documents.map(text)).toEqual(['RBA VAP Certification — Sample Battery Factory']);
      expect(documents[0].getAttribute('href')).toBe('https://credentials.sample-vap-cab.example.com/dcc/battery-003');
    });

    it('shows the issuer and the validity dates', () => {
      const { root } = render(exampleRecord());

      expect(issuingRows(root)).toEqual([
        ['Issued by', 'Sample Battery Mfg GmbH'],
        ['Valid from', '2025-01-15T00:00:00Z'],
        ['Valid until', '2028-01-15T00:00:00Z'],
      ]);
    });

    it('shows every optional section heading in the v0.7.0 order', () => {
      const { root } = render(exampleRecord());

      expect(headings(root)).toEqual([...optionalHeadings, 'Issuing details']);
    });
  });

  describe('a record with only the required fields', () => {
    it('shows the name, the country code and the issuing details, and no optional heading or row', () => {
      const { html, root } = render(requiredOnlyRecord());

      expect(html).not.toContain('[object Object]');
      expect(text(root.querySelector('h1'))).toBe('Sample Battery Factory');
      expect(root.querySelector('.name-description p')).toBeNull();
      expect(headings(root)).toEqual(['Issuing details']);
      expect(facilityLabels(root)).toEqual(['Country']);
      expect(text(facilityRow(root, 'Country'))).toBe('DE');
      expect(issuingRows(root)).toEqual([
        ['Issued by', 'Sample Battery Mfg GmbH'],
        ['Valid from', '2025-01-15T00:00:00Z'],
      ]);
    });

    it('shows no Address row for an address that holds only a country', () => {
      const record = requiredOnlyRecord();
      record.credentialSubject.countryOfOperation = { countryCode: 'DE', countryName: 'Germany' };
      record.credentialSubject.address = { addressCountry: { countryCode: 'JP', countryName: 'Japan' } };

      const { root } = render(record);

      expect(facilityLabels(root)).toEqual(['Country']);
      expect(text(facilityRow(root, 'Country'))).toBe('Germany (DE)');
      expect(headings(root)).toEqual(['Issuing details']);
    });
  });

  it('shows a country given as a code only as the code', () => {
    const record = exampleRecord();
    record.credentialSubject.countryOfOperation = { countryCode: 'DE' };

    const { html, root } = render(record);

    expect(html).not.toContain('[object Object]');
    expect(text(facilityRow(root, 'Country'))).toBe('DE');
  });

  it('leaves out the Address row when the record has no address', () => {
    const record = exampleRecord();
    delete record.credentialSubject.address;

    const { root } = render(record);

    expect(facilityLabels(root)).toEqual(['owner', 'Registered ID', 'Country', 'Geolocation', 'Processes']);
  });

  it.each([
    ['streetAddress', 'Industriestrasse 42,'],
    ['addressLocality', 'Salzgitter,'],
    ['addressRegion', 'Lower Saxony'],
    ['postalCode', '38239'],
  ])('shows the Address row for an address whose only line is %s', (line, shown) => {
    const record = exampleRecord();
    const { address } = record.credentialSubject;
    record.credentialSubject.address = { [line]: address[line], addressCountry: address.addressCountry };

    const { root } = render(record);

    expect(facilityLabels(root)).toContain('Address');
    expect(text(facilityRow(root, 'Address'))).toBe(shown);
    expect(facilityRow(root, 'Address').querySelector('a')!.getAttribute('href')).toBe(
      'https://plus.codes/9F4FXR22+22',
    );
  });

  it('shows an address with no plus code as plain text', () => {
    const record = exampleRecord();
    delete record.credentialSubject.locationInformation.plusCode;

    const { root } = render(record);

    const address = facilityRow(root, 'Address');
    expect(address.querySelector('a')).toBeNull();
    expect(text(address.querySelector('.white-text'))).toBe('Industriestrasse 42, Salzgitter, Lower Saxony 38239');
  });

  it('gathers the conformity topics of every criterion a claim references', () => {
    const record = exampleRecord();
    const [first, second] = record.credentialSubject.performanceClaim;
    first.referenceCriteria.push(second.referenceCriteria[0]);

    const { root } = render(record);

    expect([...claimCard(root, first.name).querySelectorAll('.conformity-topic-tag')].map(text)).toEqual([
      'Greenhouse Gas Emissions',
      'Renewable Energy Use',
    ]);
  });
});
