import { readFileSync } from 'fs';
import { dirname, join } from 'path';

/**
 * Renders the bundled v0.8.0 product passport template the way the verify page
 * does and asserts on what a reader of the passport sees. The verify page
 * renders through `@uncefact/vckit-renderer`, which compiles the stored
 * template with its own Handlebars dependency, with no helpers registered, and
 * the page then inserts the output into a div. Handlebars is resolved from that
 * package so the engine here is the one the product uses.
 */
type Handlebars = { compile: (template: string) => (data: unknown) => string };
const handlebars = jest.requireActual<Handlebars>(
  require.resolve('handlebars', { paths: [dirname(require.resolve('@uncefact/vckit-renderer'))] }),
);

const templateDir = join(__dirname, '../../templates/v0.8.0/digital_product_passport');
const template = handlebars.compile(readFileSync(join(templateDir, 'template.hbs'), 'utf8'));

type Passport = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fresh copy of the shipped example data for one case to change. */
function examplePassport(): Passport {
  return JSON.parse(readFileSync(join(templateDir, 'example-data.json'), 'utf8'));
}

/** Renders the passport into a div attached to the document, as the verify page does. */
function render(passport: Passport): { html: string; root: HTMLElement } {
  const html = template(passport);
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

/** The value cell of the table row whose label reads `label`. */
function rowValue(root: HTMLElement, label: string): Element {
  const row = [...root.querySelectorAll('.table-item')].find((item) => text(item.querySelector('span')) === label);
  if (!row) throw new Error(`No row labelled ${label}`);
  return row.querySelector('.item-value')!;
}

/** The material card whose title names `name`. */
function materialCard(root: HTMLElement, name: string): Element {
  const card = [...root.querySelectorAll('.composition-box-item')].find((item) =>
    text(item.querySelector('.composition-title')).endsWith(name),
  );
  if (!card) throw new Error(`No material named ${name}`);
  return card;
}

/** The text of every claimed performance line the reader sees in the claim named `claimName`. */
function performanceLines(root: HTMLElement, claimName: string): string[] {
  const claim = [...root.querySelectorAll('.cards-conformity')].find(
    (card) => text(card.querySelector('.claim-name')) === claimName,
  );
  if (!claim) throw new Error(`No claim named ${claimName}`);
  return [...claim.querySelectorAll('.performance-item')].filter(isShown).map(text);
}

/** The identifier's link and its text form, and which of the two a reader sees. */
function identifier(container: Element) {
  const link = container.querySelector('a.untp-id-link') as HTMLAnchorElement;
  const plain = container.querySelector('.untp-id-text')!;
  return { link, plain, linkShown: isShown(link), textShown: isShown(plain) };
}

describe('v0.8.0 digital product passport template', () => {
  it('renders the shipped example data with no object printed as [object Object]', () => {
    const { html, root } = render(examplePassport());

    expect(html).not.toContain('[object Object]');
    expect(text(root)).toContain('75 kWh Li-ion Battery Pack');
  });

  describe('characteristics', () => {
    it('prints a measured characteristic as its value and unit', () => {
      const { root } = render(examplePassport());

      expect(text(rowValue(root, 'ratedCapacity'))).toBe('150 Ah');
    });

    it('prints each inner entry of a nested characteristic', () => {
      const { root } = render(examplePassport());

      const entries = [...rowValue(root, 'initialInternalResistance').querySelectorAll('span')].map(text);
      expect(entries).toEqual(['cell: 0.8 mOhm', 'pack: 45 mOhm']);
    });

    it('prints a range as lower to upper with its unit', () => {
      const { root } = render(examplePassport());

      expect(text(rowValue(root, 'temperatureRangeIdleState'))).toBe('-20 to 50 CEL');
    });

    it('prints a plain text or number characteristic as its value', () => {
      const passport = examplePassport();
      passport.credentialSubject.characteristics.chemistry = 'NMC 811';
      passport.credentialSubject.characteristics.cellCount = 96;

      const { root } = render(passport);

      expect(text(rowValue(root, 'chemistry'))).toBe('NMC 811');
      expect(text(rowValue(root, 'cellCount'))).toBe('96');
    });
  });

  describe('claimed performance', () => {
    it('shows the score beside a measure, and the score alone when there is no measure', () => {
      const { root } = render(examplePassport());

      expect(performanceLines(root, 'Battery Carbon Footprint')).toEqual(['Product Carbon Footprint: 61 KGM, score B']);
      expect(performanceLines(root, 'Ethical Material Sourcing')).toEqual([
        'Supplier Due Diligence Coverage: score compliant',
      ]);
    });

    it('shows the determination and the qualitative finding when the issuer gives them', () => {
      const passport = examplePassport();
      const [carbon] = passport.credentialSubject.performanceClaim;
      carbon.claimedPerformance = [
        { ...carbon.claimedPerformance[0], determination: 'conditional' },
        { determination: 'pass', qualitativeFinding: 'All cells passed the abuse tests.' },
      ];

      const { root } = render(passport);

      expect(performanceLines(root, 'Battery Carbon Footprint')).toEqual([
        'Product Carbon Footprint: 61 KGM, score B, conditional',
        'Determination: pass',
        'All cells passed the abuse tests.',
      ]);
    });
  });

  describe('zero values', () => {
    it('shows a zero recycled share', () => {
      const { root } = render(examplePassport());

      const tags = [...materialCard(root, 'Graphite (anode material)').querySelectorAll('.composition-tag-item')];
      expect(tags.filter(isShown).map(text)).toContain('Recycled 0');
    });

    it('shows a zero mass fraction', () => {
      const passport = examplePassport();
      passport.credentialSubject.materialProvenance[0].massFraction = 0;

      const { root } = render(passport);

      const percent = materialCard(root, 'Copper cathode').querySelector('.composition-percent')!;
      expect(text(percent)).toBe('0');
      expect(isShown(percent)).toBe(true);
    });
  });

  describe('hazard flag', () => {
    const hazardRow = (card: Element) =>
      [...card.querySelectorAll('.composition-tag-item')].find((item) => text(item).startsWith('Hazard'))!;

    it('marks the row with the flag the material carries, true or false', () => {
      const { html, root } = render(examplePassport());

      const cobalt = hazardRow(materialCard(root, 'Cobalt sulphate'));
      expect(cobalt.classList).toContain('untp-flag-true');
      expect(text(cobalt.querySelector('.untp-flag-value'))).toBe('true');
      expect(isShown(cobalt)).toBe(true);

      const copper = hazardRow(materialCard(root, 'Copper cathode'));
      expect(copper.classList).toContain('untp-flag-false');
      expect(text(copper.querySelector('.untp-flag-value'))).toBe('false');
      expect(isShown(copper)).toBe(true);

      // A browser prints Yes or No in place of the raw value; jsdom does not
      // compute ::after content, so the rules themselves are checked.
      expect(isShown(cobalt.querySelector('.untp-flag-value')!)).toBe(false);
      expect(html).toMatch(/\.untp-flag-true::after\s*\{\s*content:\s*"Yes";\s*\}/);
      expect(html).toMatch(/\.untp-flag-false::after\s*\{\s*content:\s*"No";\s*\}/);
    });

    it('hides the hazard row when the material carries no flag, and leaves the other rows as they are', () => {
      const passport = examplePassport();
      delete passport.credentialSubject.materialProvenance[0].hazardous;

      const { root } = render(passport);

      const absent = hazardRow(materialCard(root, 'Copper cathode'));
      expect(absent.className).toBe('composition-tag-item untp-flag-');
      expect(text(absent.querySelector('.untp-flag-value'))).toBe('');
      expect(isShown(absent)).toBe(false);

      const lithium = hazardRow(materialCard(root, 'Lithium carbonate'));
      expect(lithium.classList).toContain('untp-flag-false');
      expect(isShown(lithium)).toBe(true);
    });
  });

  describe('identifiers', () => {
    const webAddress = 'https://register.example.com/entity/42';
    const did = 'did:web:entity.example.com';

    const places: Array<[string, (passport: Passport, id: string) => void, (root: HTMLElement) => Element]> = [
      [
        'issuer',
        (passport, id) => {
          passport.issuer.id = id;
        },
        (root) => rowValue(root, 'Registered ID'),
      ],
      [
        'related party',
        (passport, id) => {
          passport.credentialSubject.relatedParty[0].party.id = id;
        },
        (root) => rowValue(root, 'manufacturer'),
      ],
      [
        'facility',
        (passport, id) => {
          passport.credentialSubject.producedAtFacility.id = id;
        },
        (root) => rowValue(root, 'Produced at'),
      ],
      [
        'reference criterion',
        (passport, id) => {
          passport.credentialSubject.performanceClaim[0].referenceCriteria[0].id = id;
        },
        (root) => root.querySelector('.cards-conformity a.untp-id-link')!.parentElement!,
      ],
    ];

    it.each(places)('shows a web address %s identifier as a link', (_place, setId, locate) => {
      const passport = examplePassport();
      setId(passport, webAddress);

      const { link, linkShown, textShown } = identifier(locate(render(passport).root));

      expect(link.getAttribute('href')).toBe(webAddress);
      expect(linkShown).toBe(true);
      expect(textShown).toBe(false);
    });

    it.each(places)('shows a DID %s identifier as text, not as a link', (_place, setId, locate) => {
      const passport = examplePassport();
      setId(passport, did);

      const container = locate(render(passport).root);
      const { plain, linkShown, textShown } = identifier(container);

      expect(linkShown).toBe(false);
      expect(textShown).toBe(true);
      expect(text(plain)).toContain(did);
      expect(visibleText(container)).toContain(did);
    });
  });

  describe('substances of concern and safety information', () => {
    const details = (card: Element) => [...card.querySelectorAll('.composition-detail')];

    it('shows a substance of concern with its identifier, concentration, location and list', () => {
      const { root } = render(examplePassport());

      const [substance] = details(materialCard(root, 'Cobalt sulphate'));
      expect(visibleText(substance)).toBe(
        'Substance of concern: Cobalt sulphate (10124-43-3), 4.8 P1, Cathode active material. ' +
          'Listed on: Candidate List of substances of very high concern for Authorisation',
      );
      const { link, linkShown } = identifier(substance);
      expect(link.getAttribute('href')).toBe(
        'https://echa.europa.eu/substance-information/-/substanceinfo/100.209.023',
      );
      expect(linkShown).toBe(true);
    });

    it('shows a link to the safety information when the material has it', () => {
      const passport = examplePassport();
      passport.credentialSubject.materialProvenance[0].materialSafetyInformation = {
        linkURL: 'https://docs.example.com/sds/copper.pdf',
        linkName: 'Copper safety data sheet',
      };

      const { root } = render(passport);

      const [safety] = details(materialCard(root, 'Copper cathode'));
      expect(visibleText(safety)).toBe('Safety information: Copper safety data sheet');
      const { link, linkShown } = identifier(safety);
      expect(link.getAttribute('href')).toBe('https://docs.example.com/sds/copper.pdf');
      expect(text(link)).toBe('Copper safety data sheet');
      expect(linkShown).toBe(true);
    });

    it('prints nothing for either when the material has neither', () => {
      const { root } = render(examplePassport());

      const copper = materialCard(root, 'Copper cathode');
      expect(details(copper)).toHaveLength(0);
      expect(text(copper)).not.toMatch(/Substance of concern|Safety information/);
    });
  });

  it('renders a passport with only the required fields without an empty section heading', () => {
    const example = examplePassport();
    const subject = example.credentialSubject;
    const passport: Passport = {
      '@context': example['@context'],
      id: example.id,
      issuer: { id: example.issuer.id, name: example.issuer.name },
      validFrom: example.validFrom,
      name: example.name,
      credentialSubject: {
        id: subject.id,
        name: subject.name,
        idScheme: { id: subject.idScheme.id, name: subject.idScheme.name },
        idGranularity: subject.idGranularity,
        productCategory: [
          {
            code: subject.productCategory[0].code,
            name: subject.productCategory[0].name,
            idScheme: { id: subject.productCategory[0].idScheme.id, name: subject.productCategory[0].idScheme.name },
          },
        ],
        producedAtFacility: { id: subject.producedAtFacility.id, name: subject.producedAtFacility.name },
        countryOfProduction: { countryCode: subject.countryOfProduction.countryCode },
      },
    };

    const { html, root } = render(passport);

    expect(html).not.toContain('[object Object]');
    expect([...root.querySelectorAll('.section-title')].map(text)).toEqual(['Production', 'Passport Issued By']);
    for (const heading of root.querySelectorAll('.section-title')) {
      const section = heading.closest('section')!;
      expect(section.querySelectorAll('.table-item').length).toBeGreaterThan(0);
    }
    const labels = (section: Element) => [...section.querySelectorAll('.table-item > span')].map(text);
    const [production, issuedBy] = [...root.querySelectorAll('section')].filter((section) =>
      section.querySelector('.section-title'),
    );
    expect(labels(production)).toEqual(['Product category', 'Produced at', 'Country']);
    expect(text(rowValue(root, 'Country'))).toBe('DE');
    expect(labels(issuedBy)).toEqual(['Organisation', 'Registered ID', 'Valid from']);
  });
});
