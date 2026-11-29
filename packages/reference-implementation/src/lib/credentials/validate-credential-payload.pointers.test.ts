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
});
