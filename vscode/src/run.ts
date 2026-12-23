import * as vscode from 'vscode';
import { chooseTarget, debugConfiguration } from './debug';
import { executablesOf, isTestFile, mainOf, packageOf, targetsOf } from './gyllir';
import { runGyllir } from './tasks';

/** The commands running and debugging a file, on the buttons of its editor and above its `fn main`. */
export function registerRun(): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand('ymir.run', (uri?: vscode.Uri) => launch(uri, false)),
    vscode.commands.registerCommand('ymir.debug', (uri?: vscode.Uri) => launch(uri, true)),
    vscode.languages.registerCodeLensProvider({ scheme: 'file', language: 'ymir' }, { provideCodeLenses }),
  );
}

function provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
  const offset = mainOf(document.getText());
  const dir = packageOf(document.uri.fsPath);
  if (offset === undefined || dir === undefined || isTestFile(document.uri.fsPath, dir)) return [];
  if (targetsOf(dir).every(target => target.library)) return [];
  const position = document.positionAt(offset);
  const range = new vscode.Range(position, position);
  return [
    new vscode.CodeLens(range, { title: '$(play) Run', command: 'ymir.run', arguments: [document.uri] }),
    new vscode.CodeLens(range, { title: '$(debug-alt) Debug', command: 'ymir.debug', arguments: [document.uri] }),
  ];
}

/** Runs, or debugs, the executable `uri` is a module of, or its tests for a file of the tests or of a library. */
async function launch(uri: vscode.Uri | undefined, debug: boolean): Promise<void> {
  const file = (uri ?? vscode.window.activeTextEditor?.document.uri)?.fsPath;
  const dir = file === undefined ? undefined : packageOf(file);
  if (file === undefined || dir === undefined) {
    void vscode.window.showErrorMessage('Open a file of a gyllir package to run it.');
    return;
  }
  const targets = targetsOf(dir);
  if (isTestFile(file, dir) || targets.every(target => target.library)) {
    await vscode.commands.executeCommand(debug ? 'testing.debugCurrentFile' : 'testing.runCurrentFile');
    return;
  }
  const target = await chooseTarget(executablesOf(file, dir, targets), debug ? 'debug' : 'run');
  if (target === undefined) return;
  await vscode.workspace.saveAll(false);
  if (debug) {
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(dir));
    await vscode.debug.startDebugging(folder, debugConfiguration(dir, 'run', target.name));
  } else {
    await runGyllir(dir, 'run', target.name);
  }
}
