import { ValidationError } from '@/lib/api/validation';
import type { SchemaLoader } from '@uncefact/untp-utils/loaders';

// Schema validation runs for real here, so the message is built from the
// failures the validator actually reports. Only the JSON-LD pass is replaced,
// because it fetches contexts and is not what these cases are about.
const mockValidateJsonLd = jest.fn();

jest.mock('@uncefact/untp-utils/validation', () => {
  const actual = jest.requireActual('@uncefact/untp-utils/validation');
  return {
    ...actual,
    validateJsonLd: (...args: unknown[]) => mockValidateJsonLd(...args),
  };
});

import { validateCredentialPayload } from './validate-credential-payload';

const SCHEMA_URL = 'https://schema.example.test/product-passport.json';

// One closed object (each productCategory entry) so an extra member is a failure.
const schema = {
  type: 'object',
  required: ['credentialSubject'],
  properties: {
    credentialSubject: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        modelNumber: { type: 'string' },
        productCategory: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: { code: { type: 'string' } },
          },
        },
      },
    },
  },
};

const loader: SchemaLoader = { load: jest.fn(async () => schema) };

function validSubject(): Record<string, unknown> {
  return { name: 'Widget', modelNumber: 'W-1', productCategory: [{ code: '46410' }] };
}

async function refusal(payload: unknown, schemaLoader: SchemaLoader = loader): Promise<ValidationError> {
  const error = await validateCredentialPayload(payload, [SCHEMA_URL], schemaLoader).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ValidationError);
  expect((error as ValidationError).code).toBe('SCHEMA_DOCUMENT_INVALID');
  return error as ValidationError;
}

beforeEach(() => {
  mockValidateJsonLd.mockReset();
  mockValidateJsonLd.mockResolvedValue(undefined);
});

describe('validateCredentialPayload schema refusal names the failing field', () => {
  it('names an empty required list', async () => {
    const error = await refusal({ credentialSubject: { ...validSubject(), productCategory: [] } });

    expect(error.message).toBe(
      'Schema validation failed: /credentialSubject/productCategory: must NOT have fewer than 1 items',
    );
    expect(mockValidateJsonLd).not.toHaveBeenCalled();
  });

  it('names the missing member itself, not the object that should hold it', async () => {
    const subject = validSubject();
    delete subject.name;
    const error = await refusal({ credentialSubject: subject });

    expect(error.message).toBe("Schema validation failed: /credentialSubject/name: must have required property 'name'");
  });

  it('names an extra member of a closed object, escaping ~ before / as RFC 6901 requires', async () => {
    const error = await refusal({
      credentialSubject: { ...validSubject(), productCategory: [{ code: '46410', 'lab/result~raw': 'x' }] },
    });

    expect(error.message).toBe(
      'Schema validation failed: /credentialSubject/productCategory/0/lab~1result~0raw: must NOT have additional properties',
    );
  });

  it('names a member that unevaluatedProperties refuses, escaping / in its name', async () => {
    const unevaluatedSchema = {
      type: 'object',
      properties: {
        credentialSubject: {
          type: 'object',
          properties: { name: { type: 'string' } },
          unevaluatedProperties: false,
        },
      },
    };

    const error = await refusal(
      { credentialSubject: { name: 'Widget', 'b/c': 'x' } },
      { load: async () => unevaluatedSchema },
    );

    expect(error.message).toBe(
      'Schema validation failed: /credentialSubject/b~1c: must NOT have unevaluated properties',
    );
  });

  it('names a member whose name breaks the propertyNames pattern', async () => {
    const propertyNamesSchema = {
      type: 'object',
      properties: {
        credentialSubject: { type: 'object', propertyNames: { pattern: '^[a-z]+$' } },
      },
    };

    const error = await refusal(
      { credentialSubject: { name: 'Widget', Model_Number: 'W-1' } },
      { load: async () => propertyNamesSchema },
    );

    expect(error.message).toBe(
      'Schema validation failed: /credentialSubject: must match pattern "^[a-z]+$"; ' +
        '/credentialSubject/Model_Number: property name must be valid',
    );
  });

  it('shows control characters in a member name as escapes, so the message can be stored and logged', async () => {
    const error = await refusal({
      credentialSubject: {
        ...validSubject(),
        productCategory: [{ code: '46410', 'a\u0000b': 'x', 'c\nd': 'x', '\u001b[31m': 'x' }],
      },
    });

    expect(error.message).toBe(
      'Schema validation failed: ' +
        [
          '/credentialSubject/productCategory/0/a\\u0000b: must NOT have additional properties',
          '/credentialSubject/productCategory/0/c\\u000ad: must NOT have additional properties',
          '/credentialSubject/productCategory/0/\\u001b[31m: must NOT have additional properties',
        ].join('; '),
    );
    expect(error.message).not.toMatch(/[\u0000-\u001f]/);
  });

  it('shows a control character in a key above the failing value as an escape', async () => {
    const typedValuesSchema = {
      type: 'object',
      properties: {
        credentialSubject: {
          type: 'object',
          properties: {
            measurements: { type: 'object', additionalProperties: { type: 'number' } },
          },
        },
      },
    };

    const error = await refusal(
      { credentialSubject: { measurements: { 'mass\u0000kg': 'heavy' } } },
      { load: async () => typedValuesSchema },
    );

    expect(error.message).toBe(
      'Schema validation failed: /credentialSubject/measurements/mass\\u0000kg: must be number',
    );
  });

  it('shows a lone surrogate in a member name as an escape and leaves a valid pair such as an emoji as it is', async () => {
    const error = await refusal({
      credentialSubject: {
        ...validSubject(),
        productCategory: [{ code: '46410', 'lone\ud800': 'x', 'pair😀': 'x' }],
      },
    });

    expect(error.message).toBe(
      'Schema validation failed: ' +
        [
          '/credentialSubject/productCategory/0/lone\\ud800: must NOT have additional properties',
          '/credentialSubject/productCategory/0/pair😀: must NOT have additional properties',
        ].join('; '),
    );
  });

  it('names the document root as /', async () => {
    const error = await refusal(['not', 'an', 'object']);

    expect(error.message).toBe('Schema validation failed: /: must be object');
  });

  it('lists every failure in one message, so the request can be corrected in one pass', async () => {
    const subject: Record<string, unknown> = { ...validSubject(), modelNumber: 42, productCategory: [] };
    delete subject.name;
    const error = await refusal({ credentialSubject: subject });

    expect(error.message).toBe(
      'Schema validation failed: ' +
        [
          "/credentialSubject/name: must have required property 'name'",
          '/credentialSubject/modelNumber: must be string',
          '/credentialSubject/productCategory: must NOT have fewer than 1 items',
        ].join('; '),
    );
  });

  it('shows a lone low surrogate, DEL, a C1 character and the line separator in a member name as escapes', async () => {
    const error = await refusal({
      credentialSubject: {
        ...validSubject(),
        productCategory: [{ code: '46410', '😀\udc00\u007f\u0085 ': 'x' }],
      },
    });

    expect(error.message).toBe(
      'Schema validation failed: /credentialSubject/productCategory/0/😀\\udc00\\u007f\\u0085\\u2028: must NOT have additional properties',
    );
  });
});

// The refusal message is returned in the 400, logged, stored as a refused batch
// item's error and returned on every status poll, so it is kept to at most 20
// entries and 4,096 characters, ending with a count of the failures not shown.
describe('validateCredentialPayload schema refusal stays within its limits', () => {
  const MESSAGE_LIMIT = 4096;
  const PREFIX = 'Schema validation failed: ';

  function categoriesWithAnExtraMember(count: number): Record<string, unknown> {
    return {
      credentialSubject: {
        ...validSubject(),
        productCategory: Array.from({ length: count }, () => ({ code: '46410', extra: 'x' })),
      },
    };
  }

  function extraMemberEntry(index: number): string {
    return `/credentialSubject/productCategory/${index}/extra: must NOT have additional properties`;
  }

  function entries(count: number, entry: (index: number) => string): string {
    return Array.from({ length: count }, (_, index) => entry(index)).join('; ');
  }

  it('lists twenty failures and ends with the count of the rest', async () => {
    const error = await refusal(categoriesWithAnExtraMember(21));

    expect(error.message).toBe(PREFIX + entries(20, extraMemberEntry) + '; and 1 more');
  });

  it('lists all twenty failures with no count when there are exactly twenty', async () => {
    const error = await refusal(categoriesWithAnExtraMember(20));

    expect(error.message).toBe(PREFIX + entries(20, extraMemberEntry));
  });

  it('shows a single failure unchanged', async () => {
    const error = await refusal(categoriesWithAnExtraMember(1));

    expect(error.message).toBe(PREFIX + extraMemberEntry(0));
  });

  it('stops at twenty entries when there are many failures', async () => {
    const error = await refusal(categoriesWithAnExtraMember(200));

    expect(error.message).toBe(PREFIX + entries(20, extraMemberEntry) + '; and 180 more');
    expect(error.message.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
  });

  // Any member of credentialSubject may hold an object of strings, so every
  // failing value's location starts with the name of the member that holds it.
  const objectsOfStringsSchema = {
    type: 'object',
    properties: {
      credentialSubject: {
        type: 'object',
        additionalProperties: { type: 'object', additionalProperties: { type: 'string' } },
      },
    },
  };

  function underOneLongName(failures: number): unknown {
    const values = Object.fromEntries(Array.from({ length: failures }, (_, index) => [`v${index}`, index]));
    return { credentialSubject: { ['a'.repeat(100_000)]: values } };
  }

  it('keeps the message within the limit when a location is very long, showing its beginning and the failing member', async () => {
    const error = await refusal(underOneLongName(50), { load: async () => objectsOfStringsSchema });

    // A location is capped at 300 characters. Here its final token fits, so it keeps
    // its beginning, the marker and its final token.
    const entry = (index: number): string => {
      const finalToken = `/v${index}`;
      const beginning = '/credentialSubject/' + 'a'.repeat(300 - ' ... '.length - finalToken.length - 19);
      return `${beginning} ... ${finalToken}: must be string`;
    };
    expect(error.message).toBe(PREFIX + entries(12, entry) + '; and 38 more');
    expect(error.message.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
    expect(error.message.startsWith(`${PREFIX}/credentialSubject/aaaa`)).toBe(true);
  });

  it('is still a schema refusal within the limit when the failures under a very long name are too many to list in one string', async () => {
    // Listing every location in full could not be held as one string, so a
    // message built that way would turn this refusal into a server fault.
    const failures = 6000;
    const error = await refusal(underOneLongName(failures), { load: async () => objectsOfStringsSchema });

    const body = error.message.slice(PREFIX.length);
    const shown = body.split('; ').length - 1;
    expect(error.message.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
    expect(body.endsWith(`; and ${failures - shown} more`)).toBe(true);
    expect(shown).toBe(12);
  });

  it('caps a reason that quotes a long schema pattern, listing what fits and counting the rest', async () => {
    const pattern = '^' + 'a'.repeat(4998) + '$';
    const patternSchema = {
      type: 'object',
      properties: {
        credentialSubject: {
          type: 'object',
          properties: { codes: { type: 'array', items: { type: 'string', pattern } } },
        },
      },
    };

    const error = await refusal(
      { credentialSubject: { codes: Array.from({ length: 30 }, () => 'b') } },
      { load: async () => patternSchema },
    );

    // A reason is capped at 200 characters: its beginning and the marker.
    const reason = `must match pattern "${pattern}"`.slice(0, 200 - ' ... '.length) + ' ... ';
    expect(error.message).toBe(
      PREFIX + entries(17, (index) => `/credentialSubject/codes/${index}: ${reason}`) + '; and 13 more',
    );
    expect(error.message.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
  });

  it('marks a member name too long to show and never splits a surrogate pair or an escape at the cut', async () => {
    const location = '/credentialSubject/productCategory/0/';
    const reason = ': must NOT have additional properties';
    // The location keeps its first 295 characters and ends with the marker.
    // Here the emoji would need the 295th and 296th.
    const pairAtTheCut = await refusal({
      credentialSubject: {
        ...validSubject(),
        productCategory: [{ code: '46410', ['x'.repeat(257) + '😀' + 'y'.repeat(500)]: 'x' }],
      },
    });
    // Here the six characters of the escaped NUL would need the 292nd to 297th.
    const escapeAtTheCut = await refusal({
      credentialSubject: {
        ...validSubject(),
        productCategory: [{ code: '46410', ['x'.repeat(254) + '\u0000' + 'y'.repeat(500)]: 'x' }],
      },
    });

    expect(pairAtTheCut.message).toBe(PREFIX + location + 'x'.repeat(257) + ' ... ' + reason);
    expect(escapeAtTheCut.message).toBe(PREFIX + location + 'x'.repeat(254) + ' ... ' + reason);
  });

  it('never ends a shortened location with a ~ cut from the 0 or 1 that completes it', async () => {
    const location = '/credentialSubject/productCategory/0/';
    const reason = ': must NOT have additional properties';
    // The location keeps its first 295 characters and ends with the marker.
    // Here the `~` of the escaped `~` or `/` is the 295th and its digit the 296th.
    const refusalForName = (name: string) =>
      refusal({ credentialSubject: { ...validSubject(), productCategory: [{ code: '46410', [name]: 'x' }] } });

    const tildeAtTheCut = await refusalForName('x'.repeat(257) + '~' + 'y'.repeat(500));
    const slashAtTheCut = await refusalForName('x'.repeat(257) + '/' + 'y'.repeat(500));

    expect(tildeAtTheCut.message).toBe(PREFIX + location + 'x'.repeat(257) + ' ... ' + reason);
    expect(slashAtTheCut.message).toBe(PREFIX + location + 'x'.repeat(257) + ' ... ' + reason);
  });

  it('measures the limit after escaping, so a name made of control characters keeps the message within it', async () => {
    const controlName = (suffix: string): string => '\u0001'.repeat(100) + suffix;
    const names = 'abcdefghijklmnopqrst'.split('').map(controlName);
    const error = await refusal({
      credentialSubject: {
        ...validSubject(),
        productCategory: [{ code: '46410', ...Object.fromEntries(names.map((name) => [name, 'x'])) }],
      },
    });

    // Each location is cut to 295 escaped characters and the marker.
    const entry = (): string =>
      '/credentialSubject/productCategory/0/' + '\\u0001'.repeat(43) + ' ... : must NOT have additional properties';
    expect(error.message).toBe(PREFIX + entries(11, entry) + '; and 9 more');
    expect(error.message.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
  });
});
