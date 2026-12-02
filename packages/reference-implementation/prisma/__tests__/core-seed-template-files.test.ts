/**
 * The seed uploads one default render template for every core data model it
 * creates, reading it from `src/templates/v<version>/<templateDir>/template.hbs`.
 * A missing file is only a warning and a `partial` summary at boot, so an entry
 * naming a template that is not shipped would leave that data model without its
 * default template on every deployment. The entry list lives inside `main()`
 * and is not exported, so this reads `seed.ts` as text: it takes each entry's
 * `version` and `templateDir`, checks the seed still builds the path the way
 * this test assumes, and requires every file to exist.
 */
import fs from 'node:fs';
import path from 'node:path';

const packageRoot = path.resolve(__dirname, '../..');
const seedSource = fs.readFileSync(path.join(packageRoot, 'prisma/seed.ts'), 'utf8');

/** The `version` and `templateDir` of every entry in the seed's `coreDataModels` list. */
function coreDataModelEntries(): Array<{ version: string; templateDir: string }> {
  const list = seedSource.match(/const coreDataModels = \[([\s\S]*?)\n {4}\];/);
  if (!list) throw new Error('coreDataModels list not found in prisma/seed.ts');
  return [...list[1].matchAll(/\{([^{}]*)\}/g)].map(([, body]) => {
    const field = (name: string) => body.match(new RegExp(`\\b${name}: '([^']+)'`))?.[1];
    const version = field('version');
    const templateDir = field('templateDir');
    if (!version || !templateDir) throw new Error(`Entry without version or templateDir: ${body.trim()}`);
    return { version, templateDir };
  });
}

describe('every core data model the seed creates ships its default render template', () => {
  it('builds the template path from the templates folder, the version and the templateDir', () => {
    // prisma/ is the seed's own directory in every real run, so this base is src/templates.
    expect(seedSource).toContain("const TEMPLATES_BASE = path.resolve(scriptDir, '../src/templates');");
    expect(seedSource).toContain(
      "const templatePath = path.join(TEMPLATES_BASE, `v${dm.version}`, dm.templateDir, 'template.hbs');",
    );
  });

  it('finds the template file of every entry on disk', () => {
    const entries = coreDataModelEntries();
    const templatesBase = path.join(packageRoot, 'src/templates');

    expect(entries.length).toBe((seedSource.match(/\btemplateDir: '/g) ?? []).length);
    expect(entries).toContainEqual({ version: '0.8.0', templateDir: 'digital_product_passport' });
    expect(entries).toContainEqual({ version: '0.8.0', templateDir: 'digital_facility_record' });
    expect(entries).toContainEqual({ version: '0.8.0', templateDir: 'digital_conformity_credential' });
    expect(entries).toContainEqual({ version: '0.8.0', templateDir: 'digital_identity_anchor' });
    const missing = entries
      .map(({ version, templateDir }) => path.join(`v${version}`, templateDir, 'template.hbs'))
      .filter((relative) => !fs.existsSync(path.join(templatesBase, relative)));
    expect(missing).toEqual([]);
  });
});
