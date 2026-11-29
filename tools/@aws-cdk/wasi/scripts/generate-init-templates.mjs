import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// `src/init.mjs` used to carry its own hand-maintained copies of
// `aws-cdk`'s init templates under `src/init-templates/`, one `.mjs` module
// per real template file. Nothing re-synced those copies when the `aws-cdk`
// devDependency (see package.json) got bumped, so they silently went stale.
// This script reads the real templates straight out of the installed
// `aws-cdk` package instead, every time `npm run build` runs (see
// `scripts/build.mjs`), and writes them to a single generated artifact
// under `dist/` (gitignored, like the rest of `dist/`) that `src/init.mjs`
// imports. Bumping `aws-cdk` and rebuilding is now the only thing needed to
// pick up template or language additions — there is nothing left to
// hand-edit, and nothing here hardcodes which template types or languages
// exist: both are discovered from `aws-cdk`'s own
// `lib/init-templates/` directory layout (one subdirectory per template
// type, one subdirectory per language within each), the same layout
// `InitTemplate.fromName` reads at runtime in the real CLI.

const outputPath = fileURLToPath(new URL('../dist/init-templates.generated.json', import.meta.url));

// Mirrors the file-name tests in `aws-cdk/lib/commands/init/init.js`'s
// `InitTemplate.installFiles`: a `*.hook.*` file is a build-time hook, never
// copied into a scaffolded project; a `*.template.*` file gets its content
// placeholder-expanded, with `.template` dropped from its name.
const HOOK_FILE_RE = /^.*\.hook\.(d\.)?[^.]+$/;
const TEMPLATE_FILE_RE = /^.*\.template\.[^.]+$/;

async function subdirectories(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

async function collectFiles(dir, baseDir = dir) {
  const files = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(files, await collectFiles(fullPath, baseDir));
      continue;
    }
    if (HOOK_FILE_RE.test(entry.name)) {
      continue;
    }
    const relativePath = relative(baseDir, fullPath).split('\\').join('/');
    files[relativePath] = {
      content: await readFile(fullPath, 'utf8'),
      template: TEMPLATE_FILE_RE.test(entry.name),
    };
  }
  return files;
}

export async function generateInitTemplates() {
  const awsCdkPackagePath = fileURLToPath(import.meta.resolve('aws-cdk/package.json'));
  const awsCdkRoot = dirname(awsCdkPackagePath);
  const templatesRoot = join(awsCdkRoot, 'lib', 'init-templates');

  const [cliPackage, initVersions] = await Promise.all([
    readFile(awsCdkPackagePath, 'utf8').then(JSON.parse),
    readFile(join(templatesRoot, '.init-version.json'), 'utf8').then(JSON.parse),
  ]);

  const templates = {};
  for (const templateType of await subdirectories(templatesRoot)) {
    const templateTypeDir = join(templatesRoot, templateType);
    const languages = {};
    for (const language of await subdirectories(templateTypeDir)) {
      languages[language] = await collectFiles(join(templateTypeDir, language));
    }
    templates[templateType] = languages;
  }

  return {
    cdkCliVersion: cliPackage.version,
    cdkLibVersion: initVersions['aws-cdk-lib'],
    constructsVersion: initVersions.constructs,
    templates,
  };
}

export async function writeGeneratedInitTemplates() {
  const generated = await generateInitTemplates();
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(generated, undefined, 2));
  return outputPath;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const path = await writeGeneratedInitTemplates();
  console.log(`Generated init templates from the installed aws-cdk package: ${path}`);
}
