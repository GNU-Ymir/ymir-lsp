import { existsSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import * as vscode from 'vscode';
import { debugTarget, isTestFile, packageOf, type Target, targetsOf } from './gyllir';
import { toolPath } from './settings';
import { packages, runGyllir } from './tasks';

/** A session debugging what `gyllir <command> <target>` runs in `package`, the tests of `filter` only for `test`. */
export interface YmirDebugConfiguration extends vscode.DebugConfiguration {
  command?: 'run' | 'test';
  package?: string;
  target?: string;
  filter?: string | string[];
  args?: string[];
  env?: Record<string, string>;
}

/** gdb as the debug adapter of Ymir, loading `script`, on the programs gyllir builds. */
export function registerDebugger(script: string): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.debug.registerDebugConfigurationProvider('ymir', {
      provideDebugConfigurations, resolveDebugConfiguration, resolveDebugConfigurationWithSubstitutedVariables,
    }),
    vscode.debug.registerDebugAdapterDescriptorFactory('ymir', {
      createDebugAdapterDescriptor({ configuration }) {
        const gdb = toolPath('gdb');
        if (gdb === undefined) throw new Error('gdb is missing');
        // The program is loaded first, for the breakpoints sent before the launch to be set in it
        const args = ['-q', '-i=dap', '-x', script, configuration.program];
        return new vscode.DebugAdapterExecutable(gdb, args, { cwd: configuration.cwd, env: configuration.environment });
      },
    }),
  );
}

/** The configuration debugging the package `dir`. */
export function debugConfiguration(dir: string, command: 'run' | 'test', target?: string, filter?: string[]): YmirDebugConfiguration {
  const name = `gyllir ${[command, target].filter(Boolean).join(' ')} (${basename(dir)})`;
  return { type: 'ymir', request: 'launch', name, command, package: dir, target, filter };
}

/** The target of `targets` to `verb`, the user choosing among several, `undefined` if there is none. */
export async function chooseTarget(targets: Target[], verb: string): Promise<Target | undefined> {
  if (targets.length === 0) void vscode.window.showErrorMessage(`The package has no target to ${verb}.`);
  if (targets.length <= 1) return targets[0];
  const name = await vscode.window.showQuickPick(targets.map(target => target.name), { placeHolder: `The target to ${verb}` });
  return targets.find(target => target.name === name);
}

async function provideDebugConfigurations(folder: vscode.WorkspaceFolder | undefined): Promise<vscode.DebugConfiguration[]> {
  const root = folder?.uri.fsPath;
  const configurations: YmirDebugConfiguration[] = [];
  for (const dir of await packages()) {
    if (root === undefined || !(dir === root || dir.startsWith(join(root, '/')))) continue;
    const path = '${workspaceFolder}' + dir.slice(root.length);
    const targets = targetsOf(dir);
    for (const target of targets.filter(target => !target.library)) {
      configurations.push({ ...debugConfiguration(dir, 'run', target.name), package: path });
    }
    for (const target of targets.filter(target => target.tests)) {
      configurations.push({ ...debugConfiguration(dir, 'test', target.name), package: path });
    }
  }
  return configurations;
}

/** The configuration of the package of the active file when there is no `launch.json`. */
function resolveDebugConfiguration(
  _folder: vscode.WorkspaceFolder | undefined, configuration: YmirDebugConfiguration,
): vscode.ProviderResult<YmirDebugConfiguration> {
  if (configuration.request !== undefined && configuration.request !== '') return configuration;
  const document = vscode.window.activeTextEditor?.document;
  const dir = document?.languageId === 'ymir' ? packageOf(document.uri.fsPath) : undefined;
  if (document === undefined || dir === undefined) {
    void vscode.window.showErrorMessage('Open a file of a gyllir package to debug it.');
    return undefined;
  }
  const tests = isTestFile(document.uri.fsPath, dir) || targetsOf(dir).every(target => target.library);
  return debugConfiguration(dir, tests ? 'test' : 'run');
}

/** Builds the program of `configuration`, and completes it with what gdb is given to run it, `undefined` if it did not build. */
async function resolveDebugConfigurationWithSubstitutedVariables(
  folder: vscode.WorkspaceFolder | undefined, configuration: YmirDebugConfiguration,
): Promise<YmirDebugConfiguration | undefined> {
  if (toolPath('gdb') === undefined) return undefined;
  const { command = 'run', filter = [], args = [], env, ...others } = configuration;
  const path = configuration.package ?? '';
  const dir = isAbsolute(path) ? path : join(folder?.uri.fsPath ?? '', path);
  const targets = targetsOf(dir).filter(target => command === 'test' ? target.tests : !target.library);
  const named = targets.filter(target => configuration.target === undefined || target.name === configuration.target);
  const target = await chooseTarget(named, 'debug');
  if (target === undefined) return undefined;

  const { build, program, args: programArgs } = debugTarget(dir, target, command, args, typeof filter === 'string' ? [filter] : filter);
  const [gyllir, name, ...options] = build;
  const code = await runGyllir(dir, gyllir as 'build' | 'test', name, options);
  if (code !== 0 || !existsSync(program)) {
    if (code !== undefined) void vscode.window.showErrorMessage(`'${target.name}' did not build, there is nothing to debug.`);
    return undefined;
  }
  return { ...others, program, args: programArgs, cwd: dir, environment: env };
}
