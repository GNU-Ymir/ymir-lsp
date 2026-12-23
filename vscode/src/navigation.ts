import { basename, relative } from 'node:path';
import * as vscode from 'vscode';
import { counterpartOf, createTest, locate, newTestOf } from './modules';

/** The command going from a module to its test module, and back. */
export function registerNavigation(): vscode.Disposable {
  return vscode.commands.registerCommand('ymir.toggleTestFile', toggleTestFile);
}

/** Opens the test module of the module of the active editor, created if the user agrees to, or the module it tests. */
async function toggleTestFile(): Promise<void> {
  const file = vscode.window.activeTextEditor?.document.uri.fsPath;
  const located = file === undefined ? undefined : locate(file);
  if (file === undefined || located === undefined) {
    void vscode.window.showInformationMessage('The file is not in the sources or the tests of a gyllir package.');
    return;
  }
  let other = counterpartOf(located);
  if (other === undefined && located.test) {
    void vscode.window.showInformationMessage(`No module is tested by ${basename(file)}.`);
    return;
  }
  if (other === undefined) {
    other = newTestOf(located);
    const path = relative(located.dir, other);
    if (await vscode.window.showInformationMessage(`No test module for ${basename(file)}. Create ${path}?`, 'Create') === undefined) return;
    createTest(located, other);
  }
  await vscode.window.showTextDocument(vscode.Uri.file(other));
}
