jest.mock('@/lib/api/logger');

import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { sanitiseTemplate } from './sanitise-template';

/**
 * Renders the bundled v0.8.0 identity anchor template the way the verify page
 * does and asserts on what a reader of the credential sees. The template goes
 * through the sanitiser that template upload applies, then
 * `@uncefact/vckit-renderer`'s own Handlebars dependency compiles it with no
 * helpers registered, and the page inserts the output into a div. Handlebars is
 * resolved from that package so the engine here is the one the product uses.
 *
 * The v0.8.0 template is the v0.7.0 identity anchor template with one details
 * block per registration in place of the single set of v0.7.0 subject fields.
 */
type Handlebars = { compile: (template: string) => (data: unknown) => string };
const handlebars = jest.requireActual<Handlebars>(
  require.resolve('handlebars', { paths: [dirname(require.resolve('@uncefact/vckit-renderer'))] }),
);

const templateDir = join(__dirname, '../../templates/v0.8.0/digital_identity_anchor');
const sanitised = sanitiseTemplate(readFileSync(join(templateDir, 'template.hbs'), 'utf8'));
const template = handlebars.compile(sanitised);

type Credential = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fresh copy of the shipped example data for one case to change. */
function exampleCredential(): Credential {
  return JSON.parse(readFileSync(join(templateDir, 'example-data.json'), 'utf8'));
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

/** The details block of each registration, in order. */
const blocks = (root: HTMLElement) => [...root.querySelectorAll('section.identity-details-section')];

/** Each row of a registration block, as the reader sees it: `Label: value`. */
const rows = (block: Element) =>
  [...block.querySelectorAll('.grid-row')].map(
    (row) => `${text(row.querySelector('.label'))}: ${text(row.querySelector('.grid-value'))}`,
  );

/** The labels of a registration block's rows, in order. */
const labels = (block: Element) => [...block.querySelectorAll('.grid-row .label')].map(text);

const BUSINESS = {
  registeredId: 'BR-1',
  register: { id: 'https://r.example/b', name: 'Business Register', registerType: 'business' },
};
const LAND = {
  registeredId: 'LT-2',
  registeredName: 'Parcel 2',
  register: { id: 'https://r.example/l', name: 'Land Register', registerType: 'land' },
};

describe('v0.8.0 digital identity anchor template', () => {
  describe('the shipped example data', () => {
    it('shows the entity name and id in the header, with no object or template text printed', () => {
      const { html, root } = render(exampleCredential());

      expect(html).not.toContain('[object Object]');
      expect(html).not.toContain('{{');
      expect(text(root.querySelector('.identity-title'))).toBe('DIGITAL IDENTITY ANCHOR');
      expect(text(root.querySelector('h1'))).toBe('Sample Company Pty Ltd');
      expect(text(root.querySelector('.name-description p'))).toBe('did:web:sample-company.example.com');
    });

    it('shows nothing above the header', () => {
      const { root } = render(exampleCredential());

      expect(visibleText(root).startsWith('DIGITAL IDENTITY ANCHOR Sample Company Pty Ltd')).toBe(true);
    });

    it('shows the one registration as a block with no title and no band', () => {
      const { root } = render(exampleCredential());

      const [block, ...others] = blocks(root);
      expect(others).toEqual([]);
      expect(block.querySelector('.registration-title')).toBeNull();
      expect(block.classList.contains('registration-next')).toBe(false);
      expect(rows(block)).toEqual([
        'Registered ID: BR-12345678',
        'Registered Date: 2019-04-02',
        'Register Type: business',
        'Register: Sample Business Register',
        'Recognition Scope: Private Company Limited by Shares',
      ]);
    });

    it('links the register to its id and the recognition scope to its id', () => {
      const { root } = render(exampleCredential());

      const register = [...root.querySelectorAll('.grid-row')].find(
        (row) => text(row.querySelector('.label')) === 'Register',
      )!;
      const registerLink = register.querySelector('a')!;
      expect([text(registerLink), registerLink.getAttribute('href')]).toEqual([
        'Sample Business Register',
        'https://sample-business-register.example.com/registers/business',
      ]);
      expect(
        [...root.querySelectorAll('.scope-tag')].map((tag) => [tag.tagName, text(tag), tag.getAttribute('href')]),
      ).toEqual([
        [
          'A',
          'Private Company Limited by Shares',
          'https://sample-business-register.example.com/entity-types/private-company-limited-by-shares',
        ],
      ]);
    });

    it('shows the issuer and the validity dates', () => {
      const { root } = render(exampleCredential());

      const issuing = root.querySelector('.issuing-details')!;
      expect(text(issuing.querySelector('h2'))).toBe('Issuing Details');
      expect(
        [...issuing.querySelectorAll('.grid-row-alt')].map((row) => [...row.children].map(text).join(': ')),
      ).toEqual([
        'Issued by: Sample Business Register',
        'Valid from: 2024-03-15T12:00:00Z',
        'Valid until: 2034-03-15T12:00:00Z',
      ]);
      expect(issuing.querySelector('a.issuer-link')!.getAttribute('href')).toBe(
        'did:web:sample-business-register.example.com',
      );
    });
  });

  describe('two registrations', () => {
    it('titles each block with its register name and bands only the second block', () => {
      const credential = exampleCredential();
      credential.credentialSubject.registration = [BUSINESS, LAND];

      const [first, second, ...others] = blocks(render(credential).root);

      expect(others).toEqual([]);
      expect([first, second].map((block) => text(block.querySelector('h2.registration-title')))).toEqual([
        'Business Register',
        'Land Register',
      ]);
      expect([first, second].map((block) => block.classList.contains('registration-next'))).toEqual([false, true]);
    });

    it("shows each block's rows from its own registration", () => {
      const credential = exampleCredential();
      credential.credentialSubject.registration = [BUSINESS, LAND];

      const [first, second] = blocks(render(credential).root);

      expect(rows(first)).toEqual(['Registered ID: BR-1', 'Register Type: business', 'Register: Business Register']);
      expect(rows(second)).toEqual([
        'Registered ID: LT-2',
        'Registered Name: Parcel 2',
        'Register Type: land',
        'Register: Land Register',
      ]);
      expect(first.querySelector('.grid-row a')!.getAttribute('href')).toBe('https://r.example/b');
      expect(second.querySelector('.grid-row a')!.getAttribute('href')).toBe('https://r.example/l');
    });
  });

  it('shows only the rows a registration with only its required fields carries, with no empty label', () => {
    const credential = exampleCredential();
    credential.credentialSubject.registration = [
      { registeredId: 'BR-9', register: { id: 'https://r.example/b', name: 'Business Register' } },
    ];

    const [block] = blocks(render(credential).root);

    expect(labels(block)).toEqual(['Registered ID', 'Register']);
    expect(visibleText(block)).not.toMatch(/Registered Name|Registered Date|Register Type|Recognition Scope/);
  });

  it('shows the Registered Name row when the registration carries one', () => {
    const credential = exampleCredential();
    credential.credentialSubject.registration[0].registeredName = 'Sample Company Proprietary Limited';

    expect(rows(blocks(render(credential).root)[0])).toContain('Registered Name: Sample Company Proprietary Limited');
  });

  it('shows a recognition scope with no id as text, not a link', () => {
    const credential = exampleCredential();
    credential.credentialSubject.registration[0].recognitionScope = [{ name: 'Sole trader' }];

    const { root } = render(credential);

    expect([...root.querySelectorAll('.scope-tag')].map((tag) => [tag.tagName, text(tag)])).toEqual([
      ['SPAN', 'Sole trader'],
    ]);
    expect(root.querySelector('a.scope-tag')).toBeNull();
  });

  it('does not show control type, geographic boundary, recognised-in or also-known-as values', () => {
    const credential = exampleCredential();
    Object.assign(credential.credentialSubject.registration[0], {
      controlType: 'delegated-control-value',
      geoBoundary: { id: 'https://geo.example/boundary-value', name: 'Boundary value name' },
      recognizedIn: [{ id: 'https://geo.example/recognised-value', name: 'Recognised value name' }],
    });
    credential.credentialSubject.alsoKnownAs = ['did:web:also-known-as-value.example.com'];

    expect(visibleText(render(credential).root)).not.toMatch(
      /delegated-control-value|boundary-value|Boundary value name|recognised-value|Recognised value name|also-known-as-value/,
    );
  });
});
