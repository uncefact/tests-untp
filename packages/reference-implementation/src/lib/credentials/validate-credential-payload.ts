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
      throw payloadRefusal(describeSchemaFailures(e.failures), 'SCHEMA_DOCUMENT_INVALID', e);
    }
    if (e instanceof SchemaValidationError) {
      // Fetch and compilation failures alike: the schema could not be used,
      // which is an upstream or configuration condition, not a payload fault.
      // The library's message ends with the schema address the tenant
      // registered, so capping it keeps the beginning of that address.
      throw payloadRefusal(
        `Schema validation failed: ${abbreviate(e.message, MAX_DETAIL_LENGTH)}`,
        'SCHEMA_FETCH_FAILED',
        e,
      );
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
      const where = 'url' in failure && failure.url ? ` (@context ${abbreviate(failure.url, MAX_ADDRESS_LENGTH)})` : '';
      throw payloadRefusal(
        `JSON-LD validation failed: ${abbreviate(failure.detail, MAX_DETAIL_LENGTH)}${where}`,
        code,
        e,
      );
    }
    throw e;
  }
}

/** Builds every refusal this function throws, so each message passes through boundRefusalMessage. */
function payloadRefusal(message: string, code: string, cause: unknown): ValidationError {
  return new ValidationError(boundRefusalMessage(message), { code, cause });
}

/**
 * The last step of every payload-validation refusal message: escapes the
 * message and, when it is over MAX_MESSAGE_LENGTH, keeps its beginning and
 * ends it with the marker, so the result is never longer than the limit.
 * The message is escaped because it is logged and stored for a batch item in a
 * column that refuses NUL (see escapeCodePoint). Escaping is idempotent, so
 * text that was already escaped passes unchanged.
 */
export function boundRefusalMessage(message: string): string {
  return abbreviate(message, MAX_MESSAGE_LENGTH);
}

/**
 * Ajv parameters that name the member a failure is about. Ajv's instance path
 * stops at the object that holds that member, so the member is appended to
 * give the caller the exact field. The first one present wins.
 */
const MEMBER_PARAMS = ['missingProperty', 'additionalProperty', 'unevaluatedProperty', 'propertyName'] as const;

/**
 * Limits on a payload-validation refusal message. The message is returned in
 * the 400, written to the log line, stored as a refused batch item's error and
 * returned on every status poll, so no refusal message is longer than
 * MAX_MESSAGE_LENGTH. Every length is counted after escaping.
 *
 * A location and a reason at their caps make an entry of 502 characters, so the
 * first entry and the count of the rest always fit. Twenty entries of up to 200
 * characters each fit together. A schema-load or JSON-LD detail and a
 * `@context` address at their caps fit together with their fixed text.
 */
const MAX_LISTED_FAILURES = 20;
const MAX_MESSAGE_LENGTH = 4096;
const MAX_LOCATION_LENGTH = 300;
/** The most of a shortened location given to its final token, the field to fix. */
const MAX_FINAL_TOKEN_LENGTH = 150;
const MAX_REASON_LENGTH = 200;
const MAX_DETAIL_LENGTH = 2000;
const MAX_ADDRESS_LENGTH = 2000;
/** Stands where text was left out of a message, a location, a reason, a detail or an address. */
const OMISSION_MARKER = ' ... ';

const SCHEMA_REFUSAL_PREFIX = 'Schema validation failed: ';

/**
 * Lists the schema failures in the order the validator reports them, as
 * `<location>: <reason>` entries separated by `; `. It stops after
 * MAX_LISTED_FAILURES entries, or before an entry that would take the message
 * past MAX_MESSAGE_LENGTH, and then ends with the count of the failures
 * not shown. The first entry is always shown. The library conformance check and
 * the Playground keep their own formats over the same failures.
 */
function describeSchemaFailures(failures: readonly ValidationFailure[]): string {
  let message = SCHEMA_REFUSAL_PREFIX;
  let shown = 0;
  for (const failure of failures) {
    if (shown === MAX_LISTED_FAILURES) break;
    const entry = (shown === 0 ? '' : '; ') + describeSchemaFailure(failure);
    const notShownAfterThis = failures.length - shown - 1;
    const reserved = notShownAfterThis === 0 ? 0 : notShownCount(notShownAfterThis).length;
    if (shown > 0 && message.length + entry.length + reserved > MAX_MESSAGE_LENGTH) break;
    message += entry;
    shown += 1;
  }
  return shown === failures.length ? message : message + notShownCount(failures.length - shown);
}

function notShownCount(count: number): string {
  return `; and ${count} more`;
}

/**
 * Renders one schema failure as `<location>: <reason>`. The location is written
 * with RFC 6901 token escaping, names the failing member itself, and is `/` for
 * the payload as a whole. Both parts are escaped and capped.
 */
function describeSchemaFailure(failure: ValidationFailure): string {
  const params = (failure.expected ?? {}) as Record<string, unknown>;
  const member = MEMBER_PARAMS.map((name) => params[name]).find((value): value is string => typeof value === 'string');
  const location = (failure.pointer ?? '') + (member === undefined ? '' : `/${escapePointerToken(member)}`);
  return `${abbreviateLocation(location || '/')}: ${abbreviate(failure.message, MAX_REASON_LENGTH)}`;
}

/**
 * Escapes a location and caps it at MAX_LOCATION_LENGTH. A location over the cap
 * keeps its beginning and, when it fits, its final token, with the marker where
 * text was left out.
 */
function abbreviateLocation(location: string): string {
  const whole = escapeWithin(location, MAX_LOCATION_LENGTH);
  if (whole.complete) return whole.text;
  const finalToken = escapeWithin(location.slice(location.lastIndexOf('/')), MAX_FINAL_TOKEN_LENGTH);
  const kept = finalToken.complete ? finalToken.text : '';
  return (
    locationBeginning(location, MAX_LOCATION_LENGTH - OMISSION_MARKER.length - kept.length) + OMISSION_MARKER + kept
  );
}

/**
 * The escaped beginning of a location that is being shortened. Every `~` in a
 * location starts a `~0` or `~1` token, so a `~` left last by the cut is
 * dropped rather than shown without the digit that completes it.
 */
function locationBeginning(location: string, limit: number): string {
  const { text } = escapeWithin(location, limit);
  return text.endsWith('~') ? text.slice(0, -1) : text;
}

/** Escapes the text, and when it is over the limit keeps its beginning and ends it with the marker. */
function abbreviate(text: string, limit: number): string {
  const whole = escapeWithin(text, limit);
  return whole.complete ? whole.text : escapeWithin(text, limit - OMISSION_MARKER.length).text + OMISSION_MARKER;
}

/**
 * Escapes whole code points from the start of the text while the escaped result
 * stays within the limit, so a surrogate pair or an escape is never split, and
 * the text is read no further than the limit needs.
 */
function escapeWithin(text: string, limit: number): { text: string; complete: boolean } {
  let escaped = '';
  for (const codePoint of text) {
    const next = escapeCodePoint(codePoint);
    if (escaped.length + next.length > limit) return { text: escaped, complete: false };
    escaped += next;
  }
  return { text: escaped, complete: true };
}

const UNSAFE_CODE_POINT = /^[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]$/;

/**
 * Takes one code point as the iterator of a string yields it. A C0 or C1
 * control character, DEL, a line or paragraph separator or an unpaired
 * surrogate is a single code unit and is written as a lower-case `\uXXXX`
 * escape. Anything else, including a valid surrogate pair, is returned as it is.
 */
function escapeCodePoint(codePoint: string): string {
  return UNSAFE_CODE_POINT.test(codePoint) ? `\\u${codePoint.charCodeAt(0).toString(16).padStart(4, '0')}` : codePoint;
}

/** Escapes a JSON pointer reference token (RFC 6901 section 3): `~` first, then `/`. */
function escapePointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}
