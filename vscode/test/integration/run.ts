import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';

/**
 * Runs the tests in the VS Code of `VSCODE`, or in one downloaded, without a window when `HEADLESS` is
 * set, over a copy of the sources of the tests of the server.
 */
async function main(): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'ymir-vscode-'));
  const workspace = join(directory, 'workspace');
  cpSync(resolve('../test_resources/server'), workspace, { recursive: true });
  try {
    await runTests({
      vscodeExecutablePath: process.env.VSCODE,
      extensionDevelopmentPath: resolve('.'),
      extensionTestsPath: resolve('out/integration.js'),
      launchArgs: [
        workspace,
        '--disable-extensions',
        '--disable-workspace-trust',
        ...(process.env.HEADLESS ? ['--ozone-platform=headless'] : []),
        `--user-data-dir=${join(directory, 'user')}`,
      ],
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
