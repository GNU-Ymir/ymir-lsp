import * as vscode from 'vscode';
import { findExecutable } from './budget';

/** The path of the tool `ymir.<tool>.path` sets, `undefined` once the user is told that it is missing. */
export function toolPath(tool: 'gyllir' | 'gdb'): string | undefined {
  const name = vscode.workspace.getConfiguration('ymir').get<string>(`${tool}.path`)?.trim() || tool;
  const path = findExecutable(name);
  if (path === undefined) {
    void vscode.window.showErrorMessage(`'${name}' is not an executable, nor the name of one in the PATH.`, 'Open Settings')
      .then(choice => choice && vscode.commands.executeCommand('workbench.action.openSettings', `ymir.${tool}.path`));
  }
  return path;
}
