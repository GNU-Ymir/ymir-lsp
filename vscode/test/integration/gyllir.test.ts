import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';

const workspace = vscode.workspace.workspaceFolders![0].uri.fsPath;
const demo = join(workspace, 'demo');

const MANIFEST = `name = "demo"
version = "0.1.0"
type = "executable"
license = "GPL-v3"
authors = ["me"]
description = "demo"

[registry]
local = "/nonexistent/demo"
`;

const MAIN = `use std::io;

fn add(a: i32, b: i32)-> i32 {
    let x = a * 2;
    let name = "sum";
    println(name);
    x + b
}

fn main() {
    println(add(1, 2));
}
`;

const TESTS = `use std::io;

__test {}

__test bad {
    assert(false);
}
`;

function write(path: string, text: string): string {
  const file = join(demo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** The first event of `event` that `accept` takes. */
function next<T>(event: vscode.Event<T>, accept: (value: T) => boolean = () => true): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), 50_000);
    const listener = event(value => {
      if (!accept(value)) return;
      clearTimeout(timer);
      listener.dispose();
      resolve(value);
    });
  });
}

describe('gyllir in VS Code', () => {
  let main: vscode.TextDocument;

  before(async () => {
    write('gyllir.toml', MANIFEST);
    write('test/__test__.yr', TESTS);
    main = await vscode.workspace.openTextDocument(write('src/main.yr', MAIN));
    await vscode.window.showTextDocument(main);
  });

  afterEach(async () => {
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
    await vscode.debug.stopDebugging();
  });

  it('provides the tasks of the packages', async () => {
    const tasks = (await vscode.tasks.fetchTasks({ type: 'gyllir' })).filter(task => task.definition.package === 'demo');
    assert.deepEqual(tasks.map(task => task.definition.command).sort(), ['build', 'run', 'test']);
    const build = tasks.find(task => task.definition.command === 'build')!;
    const ended = next(vscode.tasks.onDidEndTaskProcess, event => event.execution.task.definition.command === 'build');
    await vscode.tasks.executeTask(build);
    assert.equal((await ended).exitCode, 0);
    assert.ok(existsSync(join(demo, 'demo')));
  });

  it('runs and debugs main from a link above it', async () => {
    const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', main.uri);
    const ours = lenses.filter(lens => lens.command?.command.startsWith('ymir.'));
    assert.deepEqual(ours.map(lens => [lens.command!.command, lens.range.start.line]), [['ymir.run', 9], ['ymir.debug', 9]]);
    const ended = next(vscode.tasks.onDidEndTaskProcess, event => event.execution.task.definition.command === 'run');
    await vscode.commands.executeCommand(ours[0].command!.command, ...ours[0].command!.arguments!);
    assert.equal((await ended).exitCode, 0);
  });

  /** Waits for a session to stop, its frames being the ones of gdb. */
  function stopped(): Promise<{ session: vscode.DebugSession; frames: { id: number; name: string; line: number }[] }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the program did not stop')), 50_000);
      const factory = vscode.debug.registerDebugAdapterTrackerFactory('ymir', {
        createDebugAdapterTracker: session => ({
          onDidSendMessage(message) {
            if (message.type !== 'event' || message.event !== 'stopped') return;
            clearTimeout(timer);
            factory.dispose();
            session.customRequest('stackTrace', { threadId: message.body.threadId, levels: 20 })
              .then(({ stackFrames }) => resolve({ session, frames: stackFrames }), reject);
          },
        }),
      });
    });
  }

  function breakAt(file: string, line: number): void {
    vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(file), new vscode.Position(line, 0)))]);
  }

  it('stops on a breakpoint, on the frames and the values of Ymir', async () => {
    breakAt(main.uri.fsPath, 5);
    const stop = stopped();
    await vscode.commands.executeCommand('ymir.debug', main.uri);
    const { session, frames } = await stop;
    assert.deepEqual(frames.slice(0, 2).map(frame => [frame.name, frame.line]), [['main::add(i32, i32)', 6], ['main::main()', 11]]);
    const { scopes } = await session.customRequest('scopes', { frameId: frames[0].id });
    const variables = new Map<string, string>();
    for (const { variablesReference } of scopes) {
      const result = await session.customRequest('variables', { variablesReference });
      for (const { name, value } of result.variables) variables.set(name, value);
    }
    assert.deepEqual(['a', 'b', 'x', 'name'].map(name => variables.get(name)), ['1', '2', '2', '"sum"']);
    const ended = next(vscode.debug.onDidTerminateDebugSession);
    await vscode.debug.stopDebugging(session);
    await ended;
  });

  it('debugs a test alone, the collections of the GC passed over', async () => {
    const file = join(demo, 'test', '__test__.yr');
    const configuration = { type: 'ymir', request: 'launch', name: 'test', command: 'test', package: demo, filter: '__test__::bad' };
    let output = '';
    let stops = 0;
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('ymir', {
      createDebugAdapterTracker: session => ({
        onDidSendMessage(message) {
          if (message.type !== 'event') return;
          if (message.event === 'output') output += message.body.output;
          if (message.event !== 'stopped') return;
          stops++;
          void session.customRequest('continue', { threadId: message.body.threadId });
        },
      }),
    });
    try {
      breakAt(file, 5);
      const ended = next(vscode.debug.onDidTerminateDebugSession);
      assert.ok(await vscode.debug.startDebugging(undefined, configuration));
      await ended;
    } finally {
      tracker.dispose();
    }
    assert.equal(stops, 1);
    assert.match(output, /failed __test__::bad/);
  });

  it('goes from a module to its test module and back', async () => {
    const active = () => vscode.window.activeTextEditor?.document.uri.fsPath;
    await vscode.window.showTextDocument(main);
    await vscode.commands.executeCommand('ymir.toggleTestFile');
    assert.equal(active(), join(demo, 'test', '__test__.yr'));
    await vscode.commands.executeCommand('ymir.toggleTestFile');
    assert.equal(active(), main.uri.fsPath);
  });

  /** Runs the tests of the active file until `done`, once VS Code took its latest ones, and until gyllir is idle. */
  async function runCurrentFile(done: () => boolean): Promise<void> {
    const pause = (time: number) => new Promise(resolve => setTimeout(resolve, time));
    await pause(1000);
    await vscode.commands.executeCommand('testing.runCurrentFile');
    const end = Date.now() + 40_000;
    while (!done() && Date.now() < end) await pause(200);
    await pause(1500);
  }

  it('runs the tests of a file, and none past the build when it fails', async () => {
    // The states of the tests are not readable: the runs of gyllir are recorded instead
    const log = join(workspace, 'gyllir.log');
    const gyllir = join(workspace, 'gyllir.sh');
    writeFileSync(gyllir, `#!/bin/sh\ngyllir "$@"\ncode=$?\necho "$@: $code" >> '${log}'\nexit $code\n`);
    chmodSync(gyllir, 0o755);
    const settings = vscode.workspace.getConfiguration('ymir');
    await settings.update('gyllir.path', gyllir, vscode.ConfigurationTarget.Global);
    try {
      const runs = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
      const tests = await vscode.window.showTextDocument(vscode.Uri.file(join(demo, 'test', '__test__.yr')));
      const filters = '--filter __test__::0 --filter __test__::bad';
      await runCurrentFile(() => runs().length >= 2);
      assert.deepEqual(runs(), [`test --list ${filters}: 0`, `test ${filters}: 1`]);

      await tests.edit(edit => edit.insert(new vscode.Position(2, 0), 'fn broken() { undefined }\n'));
      await runCurrentFile(() => runs().length >= 3);
      assert.deepEqual(runs().slice(2), [`test --list ${filters}: 255`]);
    } finally {
      await settings.update('gyllir.path', undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
