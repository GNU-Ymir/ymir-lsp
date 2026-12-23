import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { findExecutable, MemoryBudget } from './budget';
import { registerDebugger } from './debug';
import { MANIFEST } from './gyllir';
import { registerNavigation } from './navigation';
import { registerRun } from './run';
import { YmirServer } from './server';
import { registerTasks } from './tasks';
import { registerTests } from './testing';

let output: vscode.LogOutputChannel;
let server: YmirServer | undefined;
let started = false;

/** The latest start or stop of the server, each one waiting for the one before it. */
let pending: Promise<void> = Promise.resolve();

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('Ymir Language Server', { log: true });
  context.subscriptions.push(
    output,
    registerNavigation(),
    vscode.commands.registerCommand('ymir.restartServer', restart),
    vscode.workspace.onDidOpenTextDocument(startIfNeeded),
  );
  if (vscode.workspace.isTrusted) enable(context);
  else context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => enable(context)));
}

/** Enables what runs the programs a package names. */
function enable(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    registerTasks(), registerDebugger(context.asAbsolutePath(join('gdb', 'ymir.py'))), registerRun(), registerTests(),
  );
  startIfNeeded();
}

/** Starts the server once the workspace is rooted at a package or a `.yr` file is open: the tasks alone do not need it. */
function startIfNeeded(): void {
  if (started || !vscode.workspace.isTrusted) return;
  const needed = vscode.workspace.textDocuments.some(document => document.languageId === 'ymir')
    || vscode.workspace.workspaceFolders?.some(folder => existsSync(join(folder.uri.fsPath, MANIFEST)));
  if (needed) void restart();
}

export function deactivate(): Promise<void> {
  return enqueue(stop);
}

/** Starts the server under the current settings, in place of the running one, in a trusted workspace only. */
function restart(): Promise<void> {
  started = true;
  return enqueue(async () => {
    await stop();
    if (!vscode.workspace.isTrusted) return;
    const settings = vscode.workspace.getConfiguration('ymir.server');
    const path = settings.get<string>('path')?.trim() || 'ymir-lsp';
    if (findExecutable(path) === undefined) {
      void report(`The Ymir language server '${path}' is not an executable, nor the name of one in the PATH.`, 'path');
      return;
    }
    const budget = new MemoryBudget(settings.get<number>('memoryBudget', 2048));
    server = new YmirServer(path, budget, settings.get<number>('compiledDocuments', 5), output, stoppedOnBudget);
    // Not waited for: a server that never answers can still be restarted
    server.start().catch(error => output.error(`The language server did not start: ${error}`));
  });
}

async function stop(): Promise<void> {
  const running = server;
  server = undefined;
  await running?.stop();
}

function enqueue(action: () => Promise<void>): Promise<void> {
  pending = pending.then(action).catch(error => output.error(`${error}`));
  return pending;
}

function stoppedOnBudget(budget: MemoryBudget): void {
  void report(`The Ymir language server exceeded its memory budget of ${budget.mebibytes} MiB, and was stopped.`, 'memoryBudget');
}

/** Shows an error the setting `ymir.server.<setting>` fixes, offering to open it or to restart the server. */
async function report(message: string, setting: string): Promise<void> {
  const choice = await vscode.window.showErrorMessage(message, 'Open Settings', 'Restart');
  if (choice === 'Open Settings') {
    await vscode.commands.executeCommand('workbench.action.openSettings', `ymir.server.${setting}`);
  } else if (choice === 'Restart') {
    await restart();
  }
}
