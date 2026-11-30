// Drives the refresh script's main() against a temporary copy of the bundle
// with fetch stubbed, so the refusal, repair and dry-run paths are proven
// without the network. The script is loaded by runtime URL (tsc's rootDir is
// `src`); UNTP_ARTEFACTS_ROOT points it at the temporary tree.
import { jest } from '@jest/globals';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Script = {
  main: (argv?: string[], deps?: { fetchImpl: typeof fetch }) => Promise<void>;
  ARTEFACTS: { file: string; source: string; specPath?: string; driftRef?: string }[];
  SPEC_VERSIONS: { version: string; ref: string; driftRef?: string }[];
};
const scriptUrl = new URL('../../scripts/refresh-artefacts.mjs', import.meta.url).href;
const packageRoot = new URL('../../', import.meta.url).pathname;
const SPEC_API = 'https://opensource.unicc.org/api/v4/projects/un%2Funece%2Funcefact%2Fspec-untp/repository';
const MAIN_SHA = 'feedfacefeedfacefeedfacefeedfacefeedface';
/** Where the stubbed spec repository serves a file on `main`, read at the commit `main` resolved to. */
const atMain = (specPath: string) => `${SPEC_API}/files/${encodeURIComponent(specPath)}/raw?ref=${MAIN_SHA}`;

describe('refresh-artefacts main', () => {
  let root: string;
  let script: Script;
  let exit: jest.SpiedFunction<typeof process.exit>;
  let stubbed: Map<string, string>;
  let fetchImpl: typeof fetch;
  let requested: string[];
  const run = (argv: string[]) => script.main(argv, { fetchImpl });

  beforeAll(async () => {
    // The script resolves its root when it loads, so the temporary root is
    // fixed before the import and refilled from the real bundle per test.
    root = await mkdtemp(join(tmpdir(), 'untp-artefacts-'));
    process.env.UNTP_ARTEFACTS_ROOT = root;
    script = (await import(scriptUrl)) as Script;
  });

  afterAll(async () => {
    delete process.env.UNTP_ARTEFACTS_ROOT;
    await rm(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await rm(join(root, 'artefacts'), { recursive: true, force: true });
    await rm(join(root, 'src'), { recursive: true, force: true });
    await cp(join(packageRoot, 'artefacts'), join(root, 'artefacts'), { recursive: true });
    await cp(join(packageRoot, 'src', 'bundle'), join(root, 'src', 'bundle'), { recursive: true });
    // Serve every source from the bundled copy on disk, so "published" equals "bundled".
    // `main` resolves to MAIN_SHA and holds the same files as the pin.
    stubbed = new Map();
    for (const { file, source, specPath } of script.ARTEFACTS) {
      const body = await readFile(join(packageRoot, 'artefacts', file), 'utf8');
      stubbed.set(source, body);
      if (specPath) stubbed.set(atMain(specPath), body);
    }
    stubbed.set(`${SPEC_API}/commits/main`, JSON.stringify({ id: MAIN_SHA }));
    requested = [];
    fetchImpl = (async (url: string | URL | Request) => {
      requested.push(String(url));
      const body = stubbed.get(String(url));
      return body === undefined
        ? new Response('not found', { status: 404 })
        : new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    exit = jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const corruptFile = 'context/untp/0.6.0/dia.json';

  it('--check passes on a matching tree and writes nothing', async () => {
    const before = await readFile(join(root, 'artefacts', 'manifest.json'), 'utf8');
    await run(['--check']);
    expect(exit).not.toHaveBeenCalled();
    expect(await readFile(join(root, 'artefacts', 'manifest.json'), 'utf8')).toBe(before);
  });

  it('--check refuses a corrupt bundled copy, naming it, and writes nothing', async () => {
    await writeFile(join(root, 'artefacts', corruptFile), '{not json');
    await expect(run(['--check'])).rejects.toThrow('exit 1');
    expect(await readFile(join(root, 'artefacts', corruptFile), 'utf8')).toBe('{not json');
  });

  it('a plain refresh also refuses a corrupt copy rather than hashing it', async () => {
    await writeFile(join(root, 'artefacts', corruptFile), '{not json');
    await expect(run([])).rejects.toThrow('exit 1');
    expect(await readFile(join(root, 'artefacts', corruptFile), 'utf8')).toBe('{not json');
  });

  it('--force repairs a corrupt copy from the published source', async () => {
    await writeFile(join(root, 'artefacts', corruptFile), '{not json');
    await run(['--force']);
    expect(exit).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(join(root, 'artefacts', corruptFile), 'utf8'))).toHaveProperty('@context');
  });

  it('refuses a published copy that differs unless forced', async () => {
    const entry = script.ARTEFACTS.find((a) => a.file === corruptFile)!;
    stubbed.set(entry.source, JSON.stringify({ '@context': { changed: true } }));
    await expect(run(['--check'])).rejects.toThrow('exit 1');
    await expect(run([])).rejects.toThrow('exit 1');
    await run(['--force']);
    expect(JSON.parse(await readFile(join(root, 'artefacts', corruptFile), 'utf8'))).toEqual({
      '@context': { changed: true },
    });
  });

  it('writes nothing when a later fetch fails', async () => {
    const entry = script.ARTEFACTS[script.ARTEFACTS.length - 1];
    stubbed.delete(entry.source);
    await writeFile(join(root, 'artefacts', corruptFile), '{not json');
    await expect(run(['--force'])).rejects.toThrow(/answered 404/);
    expect(await readFile(join(root, 'artefacts', corruptFile), 'utf8')).toBe('{not json');
  });

  it('rejects --check together with --force', async () => {
    await expect(run(['--check', '--force'])).rejects.toThrow('exit 1');
  });

  describe('pinned pre-release drift against main', () => {
    const dpp = () => script.ARTEFACTS.find((a) => a.file === 'schema/untp/0.8.0/dpp.json')!;
    const pinnedEntries = () => script.ARTEFACTS.filter((a) => a.driftRef === 'main');
    const refused = () =>
      (console.error as jest.Mock).mock.calls
        .map((c) => String(c[0]))
        .filter((line) => line.includes('Refresh refused'))
        .join('\n');

    it('pins every 0.8.0 source to the full commit and checks it against main, and 0.7.0 to its tag', () => {
      // Protects: the bundle stays on the reviewed pin. A source that moved to
      // `ref=main` would silently bundle whatever upstream merged last.
      const pin = script.SPEC_VERSIONS.find((v) => v.version === '0.8.0')!.ref;
      expect(pin).toMatch(/^[0-9a-f]{40}$/);
      const v080 = script.ARTEFACTS.filter((a) => a.file.includes('/0.8.0/'));
      expect(v080.map((a) => a.file).sort()).toEqual(
        [
          'context/untp/0.8.0/untp.json',
          ...['cvc', 'dcc', 'dfr', 'dia', 'dpp', 'dte', 'linkset'].map((s) => `schema/untp/0.8.0/${s}.json`),
        ].sort(),
      );
      for (const entry of v080) {
        expect(entry.source).toMatch(new RegExp(`\\?ref=${pin}$`));
        expect(entry.driftRef).toBe('main');
      }
      for (const entry of script.ARTEFACTS.filter((a) => a.file.includes('/0.7.0/'))) {
        expect(entry.source).toMatch(/\?ref=v0\.7\.0$/);
        expect(entry.driftRef).toBeUndefined();
      }
    });

    it('--check reads every pinned entry at the one commit main resolved to and prints it', async () => {
      // Protects: the operator can tell which upstream commit the drift report describes.
      await run(['--check']);
      expect(exit).not.toHaveBeenCalled();
      const logged = (console.log as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).toContain(`with main at ${MAIN_SHA}`);
      // The exact paths, so a duplicated read cannot stand in for an omitted file.
      expect(requested.filter((u) => u.endsWith(`ref=${MAIN_SHA}`)).sort()).toEqual(
        pinnedEntries()
          .map((a) => atMain(a.specPath!))
          .sort(),
      );
      expect(pinnedEntries()).toHaveLength(8);
      expect(requested.filter((u) => u.endsWith('ref=main'))).toEqual([]);
    });

    it('--check fails naming the 0.8.0 artefact that changed on main, with a re-pin message, and leaves 0.7.0 alone', async () => {
      // Protects: an upstream change after the pin reaches the operator instead of passing the scheduled check.
      stubbed.set(atMain(dpp().specPath!), JSON.stringify({ title: 'changed upstream' }));
      await expect(run(['--check'])).rejects.toThrow('exit 1');
      const report = refused();
      expect(report).toContain('schema/untp/0.8.0/dpp.json');
      expect(report).toContain('re-pin');
      expect(report).not.toContain('0.7.0');
      expect(report.match(/^\s+- /gm)).toHaveLength(1);
    });

    it('--check fails on a 404 for a file on main, naming the artefact and asking for review', async () => {
      // Protects: a renamed upstream folder (the release cut) or a degraded
      // host fails the scheduled check with one line the operator can act on.
      stubbed.delete(atMain(dpp().specPath!));
      await expect(run(['--check'])).rejects.toThrow('exit 1');
      const report = refused();
      expect(report).toMatch(
        /schema\/untp\/0\.8\.0\/dpp\.json: .* answered 404 on main .*may have moved or the host may be degraded, review before re-pinning/,
      );
      expect(report.match(/^\s+- /gm)).toHaveLength(1);
    });

    it('--check reports a 5xx or a transport failure on main as a fetch failure, not as drift', async () => {
      // Protects: an upstream outage is not mistaken for a change that needs a re-pin, and still fails the check.
      const base = fetchImpl;
      const contextPath = script.ARTEFACTS.find((a) => a.file === 'context/untp/0.8.0/untp.json')!.specPath!;
      fetchImpl = (async (url: string | URL | Request) => {
        if (String(url) === atMain(dpp().specPath!)) return new Response('busy', { status: 503 });
        if (String(url) === atMain(contextPath)) throw new TypeError('fetch failed');
        return base(url);
      }) as typeof fetch;
      await expect(run(['--check'])).rejects.toThrow('exit 1');
      const report = refused();
      expect(report).toMatch(/schema\/untp\/0\.8\.0\/dpp\.json: fetch failed .*answered 503/);
      expect(report).toMatch(/context\/untp\/0\.8\.0\/untp\.json: fetch failed/);
      expect(report).not.toContain('re-pin');
    });

    it('--check fails when main cannot be resolved to a commit', async () => {
      // Protects: a drift check that could not run never reports success.
      stubbed.delete(`${SPEC_API}/commits/main`);
      await expect(run(['--check'])).rejects.toThrow('exit 1');
      expect(refused()).toMatch(/could not resolve main to a commit/);
    });

    it.each([
      ['a branch name', { id: 'main' }, 'main'],
      ['no id', {}, 'undefined'],
      ['a number', { id: 42 }, '42'],
    ])('--check fails without reading any file when the commit lookup returns %s', async (_label, body, badRef) => {
      // Protects: the drift report always describes one fixed commit. A lookup
      // that names a branch, or nothing, must not let the check read the files
      // at a moving ref and pass. The files are served at the bad ref too, so
      // only the commit id check stands between this run and a green result.
      stubbed.set(`${SPEC_API}/commits/main`, JSON.stringify(body));
      for (const entry of pinnedEntries())
        stubbed.set(atMain(entry.specPath!).replace(MAIN_SHA, badRef), stubbed.get(entry.source)!);
      await expect(run(['--check'])).rejects.toThrow('exit 1');
      expect(refused()).toMatch(/could not resolve main to a commit .*not a commit id/);
      expect(requested.filter((u) => u.endsWith(`ref=${badRef}`))).toEqual([]);
      expect(requested.slice(requested.indexOf(`${SPEC_API}/commits/main`) + 1)).toEqual([]);
    });

    it('--check reports an unreadable older source and a 0.8.0 change on main in one run', async () => {
      // Protects: an outage at an unrelated host does not hide a 0.8.0 change
      // upstream; the operator sees both from one scheduled run.
      const legacy = script.ARTEFACTS[script.ARTEFACTS.length - 1];
      expect(legacy.driftRef).toBeUndefined();
      stubbed.set(atMain(dpp().specPath!), JSON.stringify({ title: 'changed upstream' }));
      const base = fetchImpl;
      fetchImpl = (async (url: string | URL | Request) =>
        String(url) === legacy.source ? new Response('busy', { status: 503 }) : base(url)) as typeof fetch;
      await expect(run(['--check'])).rejects.toThrow('exit 1');
      const report = refused();
      expect(report).toContain(`${legacy.file}: fetch failed (${legacy.source} answered 503)`);
      expect(report).toContain(
        `schema/untp/0.8.0/dpp.json: ${dpp().specPath} on main (${MAIN_SHA}) differs from the pinned copy`,
      );
      expect(report.match(/^\s+- /gm)).toHaveLength(2);
    });

    it('--check names a 0.8.0 artefact whose pin could not be read as not compared, and compares the other seven', async () => {
      // Protects: a pinned read that fails is reported as a comparison that
      // did not run, not mistaken for a pass, and the rest are still compared.
      const base = fetchImpl;
      fetchImpl = (async (url: string | URL | Request) =>
        String(url) === dpp().source ? new Response('busy', { status: 503 }) : base(url)) as typeof fetch;
      await expect(run(['--check'])).rejects.toThrow('exit 1');
      const report = refused();
      expect(report).toContain(`schema/untp/0.8.0/dpp.json: fetch failed (${dpp().source} answered 503)`);
      expect(report).toContain(
        'schema/untp/0.8.0/dpp.json: not compared with main, because its pinned source could not be read',
      );
      expect(report.match(/^\s+- /gm)).toHaveLength(2);
      const comparedWithMain = requested.filter((u) => u.endsWith(`ref=${MAIN_SHA}`)).sort();
      expect(comparedWithMain).toHaveLength(7);
      expect(comparedWithMain).toEqual(
        pinnedEntries()
          .filter((a) => a.file !== dpp().file)
          .map((a) => atMain(a.specPath!))
          .sort(),
      );
    });

    it('a refresh stops at the first source it cannot read and writes nothing', async () => {
      // Protects: a refresh never writes from a partial set of sources; only
      // the check carries on past a failed read.
      const failing = dpp();
      const later = script.ARTEFACTS.slice(script.ARTEFACTS.indexOf(failing) + 1).map((a) => a.source);
      const missing = join(root, 'artefacts', 'schema', 'untp', '0.6.0', 'dpp.json');
      await rm(missing);
      const manifestBefore = await readFile(join(root, 'artefacts', 'manifest.json'), 'utf8');
      const base = fetchImpl;
      fetchImpl = (async (url: string | URL | Request) =>
        String(url) === failing.source ? new Response('busy', { status: 503 }) : base(url)) as typeof fetch;
      await expect(run([])).rejects.toThrow(/answered 503/);
      expect(requested.filter((u) => later.includes(u))).toEqual([]);
      await expect(readFile(missing, 'utf8')).rejects.toThrow(/ENOENT/);
      expect(await readFile(join(root, 'artefacts', 'manifest.json'), 'utf8')).toBe(manifestBefore);
    });

    it.each([
      {
        label: 'the bundled copy differs from the pin and the pin equals main',
        bundled: { title: 'damaged locally' },
        pin: undefined,
        expected: ['published copy differs from the bundled one'],
      },
      {
        label: 'the pin differs from main and the bundled copy equals main',
        bundled: undefined,
        pin: { title: 'pin differs from main' },
        expected: [
          'published copy differs from the bundled one',
          'differs from the pinned copy; review the change and re-pin',
        ],
      },
    ])(
      '--check compares main with the content read at the pin, not with the bundled copy, when $label',
      async ({ bundled, pin, expected }) => {
        // Protects: local damage and an upstream change get different actions.
        // A check that compared the bundled copy with main would ask for a
        // re-pin in the first case and miss the upstream change in the second.
        if (bundled) await writeFile(join(root, 'artefacts', dpp().file), JSON.stringify(bundled));
        if (pin) stubbed.set(dpp().source, JSON.stringify(pin));
        await expect(run(['--check'])).rejects.toThrow('exit 1');
        const lines = refused()
          .split('\n')
          .filter((line) => /^\s+- /.test(line));
        expect(lines).toHaveLength(expected.length);
        expected.forEach((text, i) => {
          expect(lines[i]).toContain('schema/untp/0.8.0/dpp.json');
          expect(lines[i]).toContain(text);
        });
      },
    );

    it('a refresh never contacts main and writes from the pin', async () => {
      // Protects: the bundled bytes always come from the reviewed pin, whatever main holds.
      stubbed.set(atMain(dpp().specPath!), JSON.stringify({ title: 'changed upstream' }));
      await rm(join(root, 'artefacts', 'schema', 'untp', '0.8.0', 'dpp.json'));
      await run([]);
      expect(exit).not.toHaveBeenCalled();
      expect(
        requested.filter((u) => u.includes('/commits/') || u.includes(`ref=${MAIN_SHA}`) || u.endsWith('ref=main')),
      ).toEqual([]);
      expect(await readFile(join(root, 'artefacts', 'schema', 'untp', '0.8.0', 'dpp.json'), 'utf8')).toBe(
        await readFile(join(packageRoot, 'artefacts', 'schema', 'untp', '0.8.0', 'dpp.json'), 'utf8'),
      );
    });
  });
});
