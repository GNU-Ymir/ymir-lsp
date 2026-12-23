import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import * as vscode from 'vscode';
import { chooseTarget, debugConfiguration } from './debug';
import { filterArguments, moduleOf, packageOf, targetsOf, testsOf } from './gyllir';
import { failuresOf, parseList, parseResults, type Results, withoutColors } from './results';
import { toolPath } from './settings';
import { EXCLUDED } from './tasks';

/** The tests of the packages of the workspace, by package and by module, and the profiles running and debugging them. */
class Tests implements vscode.Disposable {
  private readonly controller = vscode.tests.createTestController('ymir', 'Ymir');
  private readonly subscriptions: vscode.Disposable[] = [this.controller];

  /** The name of each `__test`, the items of the packages and the modules having none. */
  private readonly names = new WeakMap<vscode.TestItem, string>();

  constructor() {
    const { controller } = this;
    controller.createRunProfile('Run', vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token), true);
    controller.createRunProfile('Debug', vscode.TestRunProfileKind.Debug, (request, token) => this.debug(request, token), true);
    controller.resolveHandler = async item => {
      if (item === undefined) await this.discover();
    };
    controller.refreshHandler = () => this.discover();

    const watcher = vscode.workspace.createFileSystemWatcher('**/*.yr');
    this.subscriptions.push(
      watcher,
      watcher.onDidCreate(uri => this.read(uri)),
      watcher.onDidChange(uri => this.read(uri)),
      watcher.onDidDelete(uri => this.update(uri, '')),
      vscode.workspace.onDidOpenTextDocument(document => this.updateDocument(document)),
      vscode.workspace.onDidChangeTextDocument(event => this.updateDocument(event.document)),
    );
    for (const document of vscode.workspace.textDocuments) this.updateDocument(document);
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }

  private async discover(): Promise<void> {
    for (const uri of await vscode.workspace.findFiles('**/*.yr', EXCLUDED)) await this.read(uri);
  }

  private async read(uri: vscode.Uri): Promise<void> {
    if (vscode.workspace.textDocuments.some(document => document.uri.toString() === uri.toString())) return;
    try {
      this.update(uri, await readFile(uri.fsPath, 'utf8'));
    } catch {
      this.update(uri, '');
    }
  }

  private updateDocument(document: vscode.TextDocument): void {
    if (document.languageId === 'ymir') this.update(document.uri, document.getText());
  }

  /** Replaces the tests of the file `uri` by the ones of `text`. */
  private update(uri: vscode.Uri, text: string): void {
    if (uri.scheme !== 'file' || /[\\/]\.(deps|target)[\\/]/.test(uri.fsPath)) return;
    const dir = packageOf(uri.fsPath);
    if (dir === undefined) return;
    const module = moduleOf(uri.fsPath, dir);
    const tests = module === undefined ? [] : testsOf(text, module);

    let root = this.controller.items.get(dir);
    if (module === undefined || tests.length === 0) {
      root?.children.delete(uri.toString());
      if (root?.children.size === 0) this.controller.items.delete(dir);
      return;
    }
    if (root === undefined) {
      root = this.controller.createTestItem(dir, basename(dir), vscode.Uri.file(dir));
      this.controller.items.add(root);
    }
    let file = root.children.get(uri.toString());
    if (file === undefined) {
      file = this.controller.createTestItem(uri.toString(), module, uri);
      root.children.add(file);
    }
    const lines = lineStarts(text);
    file.children.replace(tests.map(({ name, offset }) => {
      const item = this.controller.createTestItem(name, name.slice(module.length + 2), uri);
      const line = lines.findLastIndex(start => start <= offset);
      const start = new vscode.Position(line, offset - lines[line]);
      item.range = new vscode.Range(start, start.translate(0, '__test'.length));
      this.names.set(item, name);
      return item;
    }));
  }

  /** The tests `request` asks for by package, and whether they are all the ones of the package. */
  private async requested(request: vscode.TestRunRequest): Promise<Map<string, { items: vscode.TestItem[]; all: boolean }>> {
    if (request.include === undefined) await this.discover();
    const excluded = new Set(request.exclude);
    const items = new Set<vscode.TestItem>();
    const visit = (item: vscode.TestItem) => {
      if (excluded.has(item)) return;
      if (this.names.has(item)) items.add(item);
      item.children.forEach(visit);
    };
    if (request.include === undefined) this.controller.items.forEach(visit);
    request.include?.forEach(visit);

    const byPackage = new Map<string, { items: vscode.TestItem[]; all: boolean }>();
    for (const item of items) {
      const root = item.parent?.parent;
      if (root === undefined) continue;
      const all = excluded.size === 0 && (request.include === undefined || request.include.includes(root));
      const entry = byPackage.get(root.id) ?? { items: [], all };
      entry.items.push(item);
      byPackage.set(root.id, entry);
    }
    return byPackage;
  }

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
    const run = this.controller.createTestRun(request);
    try {
      const requested = await this.requested(request);
      for (const { items } of requested.values()) items.forEach(item => run.enqueued(item));
      const gyllir = toolPath('gyllir');
      if (gyllir === undefined) return;
      await vscode.workspace.saveAll(false);
      for (const [dir, { items, all }] of requested) {
        if (token.isCancellationRequested) return;
        const filters = all ? [] : filterArguments(items.map(item => this.names.get(item)!));
        await this.runPackage(run, token, gyllir, dir, items, filters);
      }
    } finally {
      run.end();
    }
  }

  /** Runs the tests `items` of the package `dir`, the ones the tests of the package do not hold being reported as such. */
  private async runPackage(
    run: vscode.TestRun, token: vscode.CancellationToken, gyllir: string, dir: string, items: vscode.TestItem[], filters: string[],
  ): Promise<void> {
    const append = (text: string) => run.appendOutput(text.replace(/\r?\n/g, '\r\n'));
    const list = await execute(gyllir, ['test', '--list', ...filters], dir, token);
    if (token.isCancellationRequested) return;
    if (list.code !== 0) {
      append(list.output);
      const message = new vscode.TestMessage(`The tests did not build:\n${withoutColors(list.output)}`);
      items.forEach(item => run.errored(item, message));
      return;
    }

    const listed = parseList(list.output);
    const running = items.filter(item => {
      if (listed.has(this.names.get(item)!)) return true;
      run.errored(item, new vscode.TestMessage('gyllir does not run this test: its module is not one of the package, or of its tests.'));
      return false;
    });
    if (running.length === 0) return;
    running.forEach(item => run.started(item));
    const { output } = await execute(gyllir, ['test', ...filters], dir, token, append);
    if (!token.isCancellationRequested) this.report(run, running, parseResults(output, dir));
  }

  private report(run: vscode.TestRun, items: vscode.TestItem[], results: Results): void {
    for (const item of items) {
      const failures = failuresOf(this.names.get(item)!, results);
      if (failures.length > 0) {
        run.failed(item, failures.map(({ name, message, file, line }) => {
          const result = new vscode.TestMessage(name === this.names.get(item) ? message : `${name}\n${message}`);
          if (file !== undefined) result.location = new vscode.Location(vscode.Uri.file(file), new vscode.Position(line! - 1, 0));
          return result;
        }));
      } else if (results.complete) {
        run.passed(item);
      } else {
        run.errored(item, new vscode.TestMessage('The tests ended before reporting their results.'));
      }
    }
  }

  /** Debugs the tests `request` asks for, a session by package, their results being the ones the program prints. */
  private async debug(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
    const run = this.controller.createTestRun(request);
    try {
      const requested = await this.requested(request);
      await vscode.workspace.saveAll(false);
      for (const [dir, { items, all }] of requested) {
        const target = await chooseTarget(targetsOf(dir).filter(target => target.tests), 'debug');
        if (target === undefined || token.isCancellationRequested) return;
        const names = items.map(item => this.names.get(item)!);
        items.forEach(item => run.started(item));
        const output = await debugToEnd(run, token, dir, target.name, all ? [] : names);
        const results = output === undefined ? undefined : parseResults(output, dir);
        if (results?.complete) this.report(run, items, results);
        else items.forEach(item => run.skipped(item));
      }
    } finally {
      run.end();
    }
  }
}

/** Debugs the tests of `names` until the end of the session, giving what they printed, `undefined` if it did not start. */
async function debugToEnd(
  run: vscode.TestRun, token: vscode.CancellationToken, dir: string, target: string, names: string[],
): Promise<string | undefined> {
  const configuration = { ...debugConfiguration(dir, 'test', target, names), testSession: `${Date.now()}-${Math.random()}` };
  const isOurs = (session: vscode.DebugSession) => session.configuration.testSession === configuration.testSession;
  let output = '';
  let session: vscode.DebugSession | undefined;
  let end = () => {};
  const ended = new Promise<void>(resolve => {
    end = resolve;
  });
  const subscriptions = vscode.Disposable.from(
    vscode.debug.registerDebugAdapterTrackerFactory('ymir', {
      createDebugAdapterTracker: tracked => !isOurs(tracked) ? undefined : {
        onDidSendMessage(message) {
          if (message.type === 'event' && message.event === 'output') output += message.body.output;
        },
      },
    }),
    vscode.debug.onDidStartDebugSession(started => {
      if (isOurs(started)) session = started;
    }),
    vscode.debug.onDidTerminateDebugSession(terminated => {
      if (isOurs(terminated)) end();
    }),
    token.onCancellationRequested(() => vscode.debug.stopDebugging(session)),
  );
  try {
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(dir));
    if (!await vscode.debug.startDebugging(folder, configuration, { testRun: run })) return undefined;
    await ended;
    return output;
  } finally {
    subscriptions.dispose();
  }
}

/** Runs `command` in `cwd` until its end, or until `token` kills it with the programs it started. */
function execute(
  command: string, args: string[], cwd: string, token: vscode.CancellationToken, onOutput?: (text: string) => void,
): Promise<{ code: number | null; output: string }> {
  return new Promise(resolve => {
    const group = process.platform !== 'win32';
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: group });
    const cancel = token.onCancellationRequested(() => {
      if (child.pid === undefined) return;
      try {
        process.kill(group ? -child.pid : child.pid, 'SIGKILL');
      } catch {
        // It just ended
      }
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (text: string) => {
        output += text;
        onOutput?.(text);
      });
    }
    const end = (code: number | null) => {
      cancel.dispose();
      resolve({ code, output });
    };
    child.once('error', error => {
      output += error.message;
      end(null);
    });
    child.once('close', end);
  });
}

function lineStarts(text: string): number[] {
  return [0, ...[...text.matchAll(/\n/g)].map(match => match.index + 1)];
}

export function registerTests(): vscode.Disposable {
  return new Tests();
}
