import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import workshopContext from './workshop-context.json' with { type: 'json' };
import gitignoreTemplate from './init-templates/typescript/gitignore.mjs';
import npmignoreTemplate from './init-templates/typescript/npmignore.mjs';
import agentsTemplate from './init-templates/typescript/agents-md.mjs';
import readmeTemplate from './init-templates/typescript/readme-md.mjs';
import packageJsonTemplate from './init-templates/typescript/package-json.mjs';
import jestConfigTemplate from './init-templates/typescript/jest-config.mjs';
import tsconfigTemplate from './init-templates/typescript/tsconfig-json.mjs';
import cdkJsonTemplate from './init-templates/typescript/cdk-json.mjs';
import binEntryTemplate from './init-templates/typescript/bin-entry.mjs';
import libStackTemplate from './init-templates/typescript/lib-stack.mjs';
import testEntryTemplate from './init-templates/typescript/test-entry.mjs';

// Matches `cdk init app --language typescript` run with the default project
// name taken from the target directory (here fixed to "cdk-ts-workshop", to
// match the rest of this prototype), and no explicit --stack-name.
const PROJECT_NAME = 'cdk-ts-workshop';
const CDK_CLI_VERSION = '2.1149.0';
const CDK_LIB_VERSION = '^2.277.0';
const CONSTRUCTS_VERSION = '^10.5.0';
const PM_CMD_PREFIX = 'npm run';

function camelCase(name, { pascalCase = false } = {}) {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index === 0 && !pascalCase) {
        return lower;
      }
      return lower[0].toUpperCase() + lower.slice(1);
    })
    .join('');
}

const nameCamelCased = camelCase(PROJECT_NAME);
const namePascalCased = camelCase(PROJECT_NAME, { pascalCase: true });
const stackName = `${namePascalCased}Stack`;

function expandPlaceholders(template) {
  return template
    .replaceAll('%name%', PROJECT_NAME)
    .replaceAll('%stackname%', stackName)
    .replaceAll('%name.camelCased%', nameCamelCased)
    .replaceAll('%name.PascalCased%', namePascalCased)
    .replaceAll('%cdk-version%', CDK_LIB_VERSION)
    .replaceAll('%cdk-cli-version%', CDK_CLI_VERSION)
    .replaceAll('%constructs-version%', CONSTRUCTS_VERSION)
    .replaceAll('%pm-cmd%', PM_CMD_PREFIX);
}

export async function init() {
  const cdkJson = { ...JSON.parse(expandPlaceholders(cdkJsonTemplate)), context: workshopContext };

  const files = {
    '.gitignore': expandPlaceholders(gitignoreTemplate),
    '.npmignore': expandPlaceholders(npmignoreTemplate),
    'AGENTS.md': expandPlaceholders(agentsTemplate),
    'README.md': expandPlaceholders(readmeTemplate),
    'package.json': expandPlaceholders(packageJsonTemplate),
    'jest.config.js': jestConfigTemplate,
    'tsconfig.json': tsconfigTemplate,
    'cdk.json': `${JSON.stringify(cdkJson, undefined, 2)}\n`,
    [`bin/${PROJECT_NAME}.ts`]: expandPlaceholders(binEntryTemplate),
    [`lib/${PROJECT_NAME}-stack.ts`]: expandPlaceholders(libStackTemplate),
    [`test/${PROJECT_NAME}.test.ts`]: expandPlaceholders(testEntryTemplate),
  };

  const outdir = await mkdtemp(join(tmpdir(), 'cdk-wasi-init-'));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = join(outdir, relativePath);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content, 'utf8');
    }
  } finally {
    await rm(outdir, { recursive: true, force: true });
  }

  return {
    projectName: PROJECT_NAME,
    stackName,
    files,
  };
}
