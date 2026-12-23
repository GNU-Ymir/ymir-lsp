// Bundles the extension into dist/, and its tests into out/ with --tests, beside the grammar and the gdb script of the IntelliJ plugin.
import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';

const production = process.argv.includes('--production');
const options = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['vscode', 'mocha', '@vscode/test-electron'],
  sourcemap: !production,
  minify: production,
  logLevel: 'warning',
};

for (const directory of ['dist', 'textmate', 'gdb']) rmSync(directory, { recursive: true, force: true });
for (const path of ['language-configuration.json', 'syntaxes']) {
  cpSync(`../intellij/textmate/ymir/${path}`, `textmate/${path}`, { recursive: true });
}
cpSync('../intellij/gdb/ymir.py', 'gdb/ymir.py');

await build({ ...options, entryPoints: ['src/extension.ts'], outdir: 'dist' });
if (process.argv.includes('--tests')) {
  await build({
    ...options,
    entryPoints: {
      'unit/budget.test': 'test/unit/budget.test.ts',
      'unit/gyllir.test': 'test/unit/gyllir.test.ts',
      run: 'test/integration/run.ts',
      integration: 'test/integration/index.ts',
      'extension.test': 'test/integration/extension.test.ts',
      'gyllir.test': 'test/integration/gyllir.test.ts',
    },
    outdir: 'out',
  });
}
