import {
  validateAgainstSchemas,
  validateJsonLd,
  describeJsonLdFailure,
  SchemaPayloadError,
  SchemaValidationError,
  JsonLdValidationError,
} from '@uncefact/untp-utils/validation';
import type { SchemaLoader } from '@uncefact/untp-utils/loaders';
import type { ValidationFailure } from '@uncefact/untp-utils';
import { ValidationError } from '@/lib/api/validation';
import { contextCache } from './context-cache';
import { bundledArtefactsFallback } from './schema-loader';

export async function validateCredentialPayload(
  credentialPayload: unknown,
  schemaUrls: string[],
  loader: SchemaLoader,
): Promise<void> {
  try {
    await validateAgainstSchemas(credentialPayload, schemaUrls, loader);
  } catch (e) {
    if (e instanceof SchemaPayloadError) {
      const summary = e.failures.map(describeSchemaFailure).join('; ');
      throw new ValidationError(escapeUnsafeCharacters(`Schema validation failed: ${summary}`), {
        code: 'SCHEMA_DOCUMENT_INVALID',
        cause: e,
      });
    }
    if (e instanceof SchemaValidationError) {
      // Fetch and compilation failures alike: the schema could not be used,
      // which is an upstream or configuration condition, not a payload fault.
      throw new ValidationError(`Schema validation failed: ${e.message}`, { code: 'SCHEMA_FETCH_FAILED', cause: e });
    }
    throw e;
  }

  try {
    await validateJsonLd(credentialPayload, { contextCache, ...bundledArtefactsFallback });
  } catch (e) {
    if (e instanceof JsonLdValidationError) {
      // Two caller-facing classes (the 400's `code` distinguishes them): a
      // document problem carries the processor's detail so the caller knows
      // what to fix; a context problem (could not be fetched, or fetched but
      // not usable as a context) carries the typed diagnostic's condition,
      // which for a URL-policy refusal deliberately names nothing. Either way
      // the full cause chain rides on the ValidationError for the server log.
      const failure = describeJsonLdFailure(e);
      const code = failure.kind === 'document' ? 'JSONLD_DOCUMENT_INVALID' : 'JSONLD_CONTEXT_FETCH_FAILED';
      const where = 'url' in failure && failure.url ? ` (@context ${failure.url})` : '';
      throw new ValidationError(escapeUnsafeCharacters(`JSON-LD validation failed: ${failure.detail}${where}`), {
        code,
        cause: e,
      });
    }
    throw e;
  }
}

/**
 * Ajv parameters that name the member a failure is about. Ajv's instance path
 * stops at the object that holds that member, so the member is appended to
 * give the caller the exact field. The first one present wins.
 */
const MEMBER_PARAMS = ['missingProperty', 'additionalProperty', 'unevaluatedProperty', 'propertyName'] as const;

/**
 * Renders one schema failure as `<pointer>: <message>`, where the pointer is an
 * RFC 6901 JSON pointer to the failing field and `/` stands for the document
 * root. The library conformance check and the Playground keep their own
 * formats over the same failure; this one lists every failure and names the
 * member, so a refused request can be corrected in one pass.
 */
function describeSchemaFailure(failure: ValidationFailure): string {
  const params = (failure.expected ?? {}) as Record<string, unknown>;
  const member = MEMBER_PARAMS.map((name) => params[name]).find((value): value is string => typeof value === 'string');
  const pointer = (failure.pointer ?? '') + (member === undefined ? '' : `/${escapePointerToken(member)}`);
  return `${pointer || '/'}: ${failure.message}`;
}

/**
 * Writes each C0 and C1 control character, DEL, the line and paragraph
 * separators and each unpaired surrogate as a lower-case `\uXXXX` escape, and
 * leaves a valid surrogate pair as it is. Payload refusal messages quote member
 * names and processor detail taken from the caller's payload, and the message is
 * returned, logged and stored for a batch item in a column that refuses NUL.
 */
function escapeUnsafeCharacters(text: string): string {
  return text.replace(
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Escapes a JSON pointer reference token (RFC 6901 section 3): `~` first, then `/`. */
function escapePointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}
