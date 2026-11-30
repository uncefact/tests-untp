#!/usr/bin/env node
/**
 * Refreshes the bundled UNTP schema and JSON-LD context artefacts, and checks
 * the bundle against what is published.
 *
 * For each entry in ARTEFACTS, fetch the artefact from its source of truth
 * and compare it with the bundled copy. A new entry is written; an existing
 * entry that matches is left alone; an existing entry that differs makes the
 * script fail naming the artefact, unless --force is given. A released
 * artefact does not change, so a difference is an upstream change to
 * investigate, not something to absorb silently.
 *
 * Sources: spec versions from 0.7.0 come from the spec repository
 * (https://opensource.unicc.org/un/unece/uncefact/spec-untp, `artefacts/`),
 * which stays reachable when the Pages host is down. A released version is
 * read at its release tag. A pre-release version that upstream has not tagged
 * is read at a pinned commit and carries a `driftRef` (the branch upstream
 * keeps changing): under --check its entries are also compared with that
 * branch, so a change after the pin is reported for a person to review and
 * re-pin. Earlier versions predate that repository and come from the
 * publishing host.
 *
 * Usage: node scripts/refresh-artefacts.mjs [--check] [--force]
 *   --check   dry run: fetch and compare only, report what a refresh would add or
 *             refuse, write nothing, exit 1 on any difference or missing copy;
 *             also compares each pinned pre-release entry with its `driftRef`
 *             and exits 1 when it differs, answers 404 there, or cannot be fetched.
 *             A source that cannot be read fails the check but does not stop it:
 *             the remaining sources are still compared, and every pinned entry
 *             whose pin was read is still compared with its `driftRef`.
 *             Only --check contacts the `driftRef`; a refresh writes from the pin
 *             and stops at the first source it cannot read, writing nothing.
 *   --force   overwrite bundled copies that differ (after investigating)
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.UNTP_ARTEFACTS_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const ARTEFACT_DIR = join(ROOT, 'artefacts');
const BUNDLE_DIR = join(ROOT, 'src', 'bundle');
const GITLAB = 'https://opensource.unicc.org/api/v4/projects/un%2Funece%2Funcefact%2Fspec-untp/repository/files';
const LEGACY_BASE = 'https://test.uncefact.org/vocabulary/untp';

const GITLAB_COMMITS =
  'https://opensource.unicc.org/api/v4/projects/un%2Funece%2Funcefact%2Fspec-untp/repository/commits';

/** A full Git commit id: the only value the drift check reads files at. */
const COMMIT_ID = /^[0-9a-f]{40}$/i;

const gitlabRaw = (path, ref) => `${GITLAB}/${encodeURIComponent(path)}/raw?ref=${ref}`;

/**
 * The spec versions bundled from the spec repository, each read at `ref`.
 * 0.8.0 is the v1 candidate: upstream publishes it under that number on
 * `main` without a tag, so it is pinned to a full commit SHA and checked
 * against `main` for drift. It is re-bundled from the release tag once
 * upstream cuts one (uncefact/tests-untp#1238).
 */
export const SPEC_VERSIONS = [
  { version: '0.7.0', ref: 'v0.7.0' },
  { version: '0.8.0', ref: '4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300', driftRef: 'main' },
];

/** The core schema files per short type, as laid out in the spec repository from 0.7.0. */
const CORE_SCHEMAS = {
  dpp: 'DigitalProductPassport',
  dcc: 'ConformityCredential',
  dfr: 'DigitalFacilityRecord',
  dia: 'DigitalIdentityAnchor',
  dte: 'DigitalTraceabilityEvent',
  cvc: 'ConformityScheme',
};
const LEGACY_TYPES = ['dpp', 'dcc', 'dfr', 'dia', 'dte'];
const LEGACY_VERSIONS = ['0.6.0', '0.6.1'];

/**
 * Every bundled artefact: the URL consumers request, where to fetch the
 * canonical copy, and the bundled file. Files follow one layout regardless of
 * how the publishing host names them: `<schema|context>/<family>/<version>/<name>.json`,
 * where the family is `untp` or `vcdm` and the name is the UNTP short type
 * (`dpp`, `cvc`, `linkset`), `untp` for the unified context from 0.7.0, or the
 * VCDM document name.
 */
export const ARTEFACTS = [
  // The W3C Verifiable Credentials Data Model v2: the context every credential
  // declares first, and the schema the Playground validates the envelope with.
  {
    url: 'https://www.w3.org/ns/credentials/v2',
    source: 'https://www.w3.org/ns/credentials/v2',
    file: 'context/vcdm/2/credentials.json',
  },
  {
    url: 'https://w3c.github.io/vc-data-model/schema/verifiable-credential/verifiable-credential-schema.json',
    source: 'https://w3c.github.io/vc-data-model/schema/verifiable-credential/verifiable-credential-schema.json',
    file: 'schema/vcdm/2/verifiable-credential.json',
  },
  ...SPEC_VERSIONS.flatMap(({ version, ref, driftRef }) => {
    // `specPath` and `driftRef` are kept on the entry so --check can read the
    // same file on the drift branch.
    const fromSpec = (specPath, url, file) => ({
      url,
      source: gitlabRaw(specPath, ref),
      file,
      ...(driftRef ? { specPath, driftRef } : {}),
    });
    return [
      ...Object.entries(CORE_SCHEMAS).map(([short, name]) =>
        fromSpec(
          `artefacts/schema/v${version}/${short}/${name}.json`,
          `https://untp.unece.org/artefacts/schema/v${version}/${short}/${name}.json`,
          `schema/untp/${version}/${short}.json`,
        ),
      ),
      fromSpec(
        `artefacts/schema/v${version}/idr/LinksetSchema.json`,
        `https://untp.unece.org/artefacts/schema/v${version}/idr/LinksetSchema.json`,
        `schema/untp/${version}/linkset.json`,
      ),
      fromSpec(
        `artefacts/contexts/v${version}/untp-context.jsonld`,
        `https://vocabulary.uncefact.org/untp/${version}/context/`,
        `context/untp/${version}/untp.json`,
      ),
    ];
  }),
  ...LEGACY_VERSIONS.flatMap((version) =>
    LEGACY_TYPES.flatMap((short) => [
      {
        url: `${LEGACY_BASE}/${short}/untp-${short}-schema-${version}.json`,
        source: `${LEGACY_BASE}/${short}/untp-${short}-schema-${version}.json`,
        file: `schema/untp/${version}/${short}.json`,
      },
      {
        // The identifier the 0.6.x schemas declare (and credentials carry) has
        // no `context/` segment; the host serves the same document at both.
        url: `${LEGACY_BASE}/${short}/${version}/`,
        aliases: [`${LEGACY_BASE}/${short}/${version}/context/`],
        source: `${LEGACY_BASE}/${short}/${version}/`,
        file: `context/untp/${version}/${short}.json`,
      },
    ]),
  ),
];

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
/** Stored form of a bundled artefact. */
const canonical = (json) => JSON.stringify(json, null, 2) + '\n';

async function fetchJson(url, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { accept: 'application/ld+json, application/schema+json, application/json' },
    });
  } catch (cause) {
    throw new Error(`${url}: could not be fetched (${cause?.cause?.code ?? cause?.message ?? cause})`, { cause });
  }
  if (!res.ok) throw Object.assign(new Error(`${url} answered ${res.status}`), { status: res.status });
  try {
    return await res.json();
  } catch (cause) {
    throw new Error(`${url}: body is not JSON`, { cause });
  }
}

async function readBundled(file) {
  try {
    return await readFile(join(ARTEFACT_DIR, file), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  }
}

/** Recursively sorts object keys (arrays keep their order) so two documents compare by content. */
export function canonicalise(value) {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalise(value[key])]),
    );
  }
  return value;
}

const canonicalText = (json) => JSON.stringify(canonicalise(json));

/**
 * Compares a fetched artefact with the bundled copy by content (whitespace and
 * property order ignored), so a formatter touching the bundled file never
 * reads as upstream drift. Pure so it can be tested.
 */
export function classify(bundledText, fetchedText) {
  if (bundledText === undefined) return 'missing';
  let bundled;
  try {
    bundled = JSON.parse(bundledText);
  } catch {
    return 'corrupt';
  }
  return canonicalText(bundled) === canonicalText(JSON.parse(fetchedText)) ? 'same' : 'differs';
}

/** Hash of the artefact's content in canonical form, independent of file formatting and property order. */
const contentHash = (text) => sha256(canonicalText(JSON.parse(text)));

const moduleName = (file) => file.replace(/\.json$/, '').replace(/[^a-zA-Z0-9]+/g, '_');

async function writeBundleModules(entries) {
  const lines = ['// Generated by scripts/refresh-artefacts.mjs. Do not edit by hand.', ''];
  const mapLines = [];
  for (const { url, aliases, file } of entries) {
    const name = moduleName(file);
    const text = await readFile(join(ARTEFACT_DIR, file), 'utf8');
    await mkdir(join(BUNDLE_DIR, 'artefacts', dirname(file)), { recursive: true });
    await writeFile(
      join(BUNDLE_DIR, 'artefacts', file.replace(/\.json$/, '.ts')),
      `// Generated by scripts/refresh-artefacts.mjs from ${file}. Do not edit by hand.\nconst artefact: Record<string, unknown> = ${text.trimEnd()};\nexport default artefact;\n`,
    );
    lines.push(`import ${name} from './artefacts/${file.replace(/\.json$/, '.js')}';`);
    mapLines.push(`  ['${url}', ${name}],`);
    for (const alias of aliases ?? []) mapLines.push(`  ['${alias}', ${name}],`);
  }
  lines.push(
    '',
    '/** Bundled artefacts keyed by the published URL consumers request. */',
    'export const BUNDLED_ARTEFACTS: ReadonlyMap<string, Record<string, unknown>> = new Map<string, Record<string, unknown>>([',
    ...mapLines,
    ']);',
    '',
  );
  const versions = [
    ...new Set(entries.map((e) => e.file.match(/^(?:schema|context)\/untp\/([^/]+)\//)?.[1]).filter(Boolean)),
  ].sort();
  lines.push(
    '/** UNTP versions the bundle carries, ascending. */',
    `export const BUNDLED_UNTP_VERSIONS: readonly string[] = ${JSON.stringify(versions)};`,
    '',
  );
  await writeFile(join(BUNDLE_DIR, 'index.ts'), lines.join('\n'));
}

/**
 * Compares each pinned entry that has a `driftRef` with the same file on that
 * branch. The branch is resolved to one commit first, so every entry is read
 * at the same point and the report names it; a lookup that does not return a
 * full commit id is a failure to resolve, and no file is read. The comparison
 * is with the copy at the pin, so a difference means upstream moved on since
 * the pin. A file
 * read that answers 404 is reported for review too: a renamed folder is the
 * usual way a release moves its files, but a degraded host can also answer
 * 404, so the line names both causes. Any other failure to fetch is reported
 * as a fetch failure, since it says nothing about drift.
 *
 * @returns One problem line per entry that differs, answers 404 or could not be compared.
 */
async function compareWithDriftRef(entries, fetchImpl) {
  const problems = [];
  const byRef = Map.groupBy(entries, (entry) => entry.driftRef);
  for (const [driftRef, group] of byRef) {
    let sha;
    try {
      const id = (await fetchJson(`${GITLAB_COMMITS}/${encodeURIComponent(driftRef)}`, fetchImpl))?.id;
      // Only a full commit id names one fixed point. A branch name, or no id
      // at all, would read the files at a moving or meaningless ref.
      if (typeof id !== 'string' || !COMMIT_ID.test(id))
        throw new Error(`the commit lookup returned ${JSON.stringify(id) ?? 'no id'}, not a commit id`);
      sha = id;
    } catch (err) {
      problems.push(`fetch failed: could not resolve ${driftRef} to a commit (${err.message}); drift was not checked`);
      continue;
    }
    console.log(`\nComparing ${group.length} pinned artefacts with ${driftRef} at ${sha}`);
    for (const entry of group) {
      let outcome;
      try {
        const current = canonical(await fetchJson(gitlabRaw(entry.specPath, sha), fetchImpl));
        outcome = classify(entry.pinned, current) === 'same' ? 'same' : 'drifted';
        if (outcome === 'drifted')
          problems.push(
            `${entry.file}: ${entry.specPath} on ${driftRef} (${sha}) differs from the pinned copy; review the change and re-pin`,
          );
      } catch (err) {
        if (err.status === 404) {
          outcome = 'answered 404';
          problems.push(
            `${entry.file}: ${entry.specPath} answered 404 on ${driftRef} (${sha}); the file may have moved or the host may be degraded, review before re-pinning`,
          );
        } else {
          outcome = 'fetch failed';
          problems.push(
            `${entry.file}: fetch failed comparing with ${driftRef} (${err.message}); drift was not checked`,
          );
        }
      }
      console.log(`${outcome.padEnd(13)} ${entry.file} (${driftRef})`);
    }
  }
  return problems;
}

/** The one-word outcome reported for an artefact on this run. */
function describeOutcome(state, check, write) {
  if (state === 'same') return 'same';
  if (state === 'missing') return check ? 'would add' : 'added';
  return write && !check ? 'overwritten' : 'would refuse';
}

export async function main(argv = process.argv.slice(2), { fetchImpl = globalThis.fetch } = {}) {
  const check = argv.includes('--check');
  const write = argv.includes('--force');
  if (check && write) {
    console.error('--check and --force are mutually exclusive: a check writes nothing.');
    process.exit(1);
  }
  const manifest = [];
  const problems = [];
  // Everything is fetched and compared before anything is written, so a
  // failed fetch part-way through leaves the tree exactly as it was.
  const pending = [];
  const driftEntries = [];
  for (const entry of ARTEFACTS) {
    let fetched;
    try {
      fetched = canonical(await fetchJson(entry.source, fetchImpl));
    } catch (err) {
      // A refresh stops at the first failed read, before anything is written.
      // A check reports it and carries on, so one unreadable source does not
      // hide what the other sources, and the pins against their drift branch, show.
      if (!check) throw err;
      problems.push(`${entry.file}: fetch failed (${err.message})`);
      if (entry.driftRef)
        problems.push(
          `${entry.file}: not compared with ${entry.driftRef}, because its pinned source could not be read`,
        );
      console.log(`${'fetch failed'.padEnd(13)} ${entry.file}`);
      continue;
    }
    if (check && entry.driftRef) driftEntries.push({ ...entry, pinned: fetched });
    const bundled = await readBundled(entry.file);
    const state = classify(bundled, fetched);
    if (state === 'corrupt' && !write)
      problems.push(`${entry.file}: the bundled copy is not valid JSON; restore it or refresh with --force`);
    if (state === 'missing' && check) problems.push(`${entry.file}: not bundled`);
    if (state === 'differs' && !write)
      problems.push(`${entry.file}: published copy differs from the bundled one (${entry.source})`);
    const willWrite = !check && (state === 'missing' || ((state === 'differs' || state === 'corrupt') && write));
    if (willWrite) pending.push({ file: entry.file, text: fetched });
    const text = willWrite || state === 'missing' || state === 'corrupt' ? fetched : bundled;
    manifest.push({
      url: entry.url,
      ...(entry.aliases ? { aliases: entry.aliases } : {}),
      file: entry.file,
      source: entry.source,
      sha256: contentHash(text),
    });
    console.log(`${describeOutcome(state, check, write).padEnd(13)} ${entry.file}`);
  }
  // Only a check reads the drift branch: a refresh always writes from the pin.
  if (driftEntries.length) problems.push(...(await compareWithDriftRef(driftEntries, fetchImpl)));
  if (problems.length) {
    console.error('\nRefresh refused:\n' + problems.map((p) => `  - ${p}`).join('\n'));
    process.exit(1);
  }
  if (check) {
    console.log(`\n${manifest.length} artefacts checked; nothing written.`);
    return;
  }
  for (const { file, text } of pending) {
    await mkdir(join(ARTEFACT_DIR, dirname(file)), { recursive: true });
    await writeFile(join(ARTEFACT_DIR, file), text);
  }
  await writeFile(join(ARTEFACT_DIR, 'manifest.json'), JSON.stringify({ artefacts: manifest }, null, 2) + '\n');
  await writeBundleModules(ARTEFACTS);
  console.log(`\n${manifest.length} artefacts bundled.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err.stack ?? err.message);
    if (err.cause) console.error('cause:', err.cause);
    process.exit(1);
  });
}
