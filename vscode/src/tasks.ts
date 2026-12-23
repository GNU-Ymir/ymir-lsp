import { existsSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import * as vscode from 'vscode';
import { type GyllirCommand, MANIFEST, targetsOf } from './gyllir';
import { toolPath } from './settings';

/** A task running `gyllir <command> <target> <args>` in `package`, relative to its workspace folder. */
interface GyllirTaskDefinition extends vscode.TaskDefinition {
  command: GyllirCommand;
  package?: string;
  target?: string;
  args?: string[];
}

/** What a search of the sources and the packages of the workspace leaves out. */
export const EXCLUDED = '{**/.deps/**,**/.target/**,**/node_modules/**}';

/** The packages gyllir ran in, the latest first, which the locations it prints are relative to. */
let recent: string[] = [];

export function registerTasks(): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.tasks.registerTaskProvider('gyllir', { provideTasks, resolveTask }),
    vscode.tasks.onDidStartTask(event => {
      const { task } = event.execution;
      if (task.definition.type !== 'gyllir') return;
      const dir = directoryOf(task.definition as GyllirTaskDefinition, task.scope);
      if (dir !== undefined) recent = [dir, ...recent.filter(other => other !== dir)];
    }),
    vscode.window.registerTerminalLinkProvider({ provideTerminalLinks, handleTerminalLink }),
  );
}

/** The directories of the packages of the workspace. */
export async function packages(): Promise<string[]> {
  const manifests = await vscode.workspace.findFiles(`**/${MANIFEST}`, EXCLUDED);
  return manifests.filter(uri => uri.scheme === 'file').map(uri => resolve(uri.fsPath, '..')).sort();
}

/** Runs `gyllir <command> <args>` in the package `dir` in a terminal, giving its exit code, `undefined` if it did not run. */
export async function runGyllir(
  dir: string, command: GyllirCommand, target?: string, args: string[] = [],
): Promise<number | undefined> {
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(dir));
  const definition: GyllirTaskDefinition = { type: 'gyllir', command, package: dir, target, args };
  const gyllir = toolPath('gyllir');
  if (gyllir === undefined) return undefined;
  const task = createTask(definition, folder ?? vscode.TaskScope.Workspace, dir, gyllir);
  const ended: vscode.TaskProcessEndEvent[] = [];
  let listener: vscode.Disposable | undefined;
  try {
    // Listened to first: the task may end before its execution is known
    let check = () => {};
    listener = vscode.tasks.onDidEndTaskProcess(event => {
      ended.push(event);
      check();
    });
    const execution = await vscode.tasks.executeTask(task);
    return await new Promise(done => {
      check = () => {
        const end = ended.find(event => event.execution === execution);
        if (end !== undefined) done(end.exitCode);
      };
      check();
    });
  } finally {
    listener?.dispose();
  }
}

async function provideTasks(): Promise<vscode.Task[]> {
  const gyllir = vscode.workspace.getConfiguration('ymir').get<string>('gyllir.path')?.trim() || 'gyllir';
  const tasks: vscode.Task[] = [];
  for (const dir of await packages()) {
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(dir));
    if (folder === undefined) continue;
    const path = relative(folder.uri.fsPath, dir);
    const add = (command: GyllirCommand, target?: string) => {
      const definition: GyllirTaskDefinition = { type: 'gyllir', command };
      if (path !== '') definition.package = path;
      if (target !== undefined) definition.target = target;
      tasks.push(createTask(definition, folder, dir, gyllir));
    };
    const targets = targetsOf(dir);
    add('build');
    for (const target of targets) if (!target.library) add('run', targets.length > 1 ? target.name : undefined);
    if (targets.some(target => target.tests)) add('test');
  }
  return tasks;
}

function resolveTask(task: vscode.Task): vscode.Task | undefined {
  const definition = task.definition as GyllirTaskDefinition;
  const dir = directoryOf(definition, task.scope);
  const gyllir = toolPath('gyllir');
  if (dir === undefined || gyllir === undefined) return undefined;
  return createTask(definition, task.scope ?? vscode.TaskScope.Workspace, dir, gyllir);
}

function createTask(
  definition: GyllirTaskDefinition, scope: vscode.WorkspaceFolder | vscode.TaskScope, dir: string, gyllir: string,
): vscode.Task {
  const { command, target, args = [] } = definition;
  const folder = typeof scope === 'object' ? scope.uri.fsPath : undefined;
  const label = [command, target].filter(Boolean).join(' ') + (folder === dir ? '' : ` (${basename(dir)})`);
  const execution = new vscode.ProcessExecution(gyllir, [command, ...target === undefined ? [] : [target], ...args], { cwd: dir });
  // The files of a problem are relative to the workspace folder, the ones of another package are linked in the terminal only
  const task = new vscode.Task(definition, scope, label, 'gyllir', execution, folder === dir ? ['$gyllir'] : []);
  if (command === 'build') task.group = vscode.TaskGroup.Build;
  if (command === 'test') task.group = vscode.TaskGroup.Test;
  return task;
}

function directoryOf(definition: GyllirTaskDefinition, scope: vscode.Task['scope']): string | undefined {
  const path = definition.package ?? '';
  if (isAbsolute(path)) return path;
  const folder = typeof scope === 'object' ? scope : vscode.workspace.workspaceFolders?.[0];
  return folder && join(folder.uri.fsPath, path);
}

interface LocationLink extends vscode.TerminalLink {
  file: string;
  position: vscode.Position;
}

/** The locations of the diagnostics of brokkr, `src/main.yr:(4,9)`, whose file exists. */
async function provideTerminalLinks(context: vscode.TerminalLinkContext): Promise<LocationLink[]> {
  const matches = [...context.line.matchAll(/([^\s()]+\.yr):\((\d+),(\d+)\)/g)];
  if (matches.length === 0) return [];
  const { cwd } = context.terminal.creationOptions as vscode.TerminalOptions;
  const directories = [...cwd === undefined ? [] : [typeof cwd === 'string' ? cwd : cwd.fsPath], ...recent, ...await packages()];
  return matches.flatMap(match => {
    const file = directories.map(dir => resolve(dir, match[1])).find(path => existsSync(path));
    if (file === undefined) return [];
    const position = new vscode.Position(Math.max(Number(match[2]) - 1, 0), Math.max(Number(match[3]) - 1, 0));
    return [{ startIndex: match.index, length: match[0].length, tooltip: 'Open', file, position }];
  });
}

async function handleTerminalLink({ file, position }: LocationLink): Promise<void> {
  await vscode.window.showTextDocument(vscode.Uri.file(file), { selection: new vscode.Range(position, position) });
}
