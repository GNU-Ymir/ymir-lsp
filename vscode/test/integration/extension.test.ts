import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';

const workspace = vscode.workspace.workspaceFolders![0].uri.fsPath;
const settings = () => vscode.workspace.getConfiguration('ymir.server');

/** The first value of `query` that `accept` takes, asked for until the server gives it. */
async function eventually<T>(query: () => T | Thenable<T>, accept: (value: T) => boolean): Promise<T> {
  const end = Date.now() + 50_000;
  for (;;) {
    const value = await query();
    if (accept(value)) return value;
    if (Date.now() > end) assert.fail(`still ${JSON.stringify(value)}`);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}

async function open(name: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument(join(workspace, name));
  await vscode.window.showTextDocument(document);
  return document;
}

/** The position in the `rank`-th occurrence of `text`. */
function at(document: vscode.TextDocument, text: string, rank = 0): vscode.Position {
  let offset = document.getText().indexOf(text);
  for (let i = 0; i < rank; i++) offset = document.getText().indexOf(text, offset + 1);
  assert.notEqual(offset, -1, text);
  return document.positionAt(offset + 1);
}

function execute<T>(command: string, ...args: unknown[]): Thenable<T> {
  return vscode.commands.executeCommand<T>(command, ...args);
}

describe('ymir-lsp in VS Code', () => {
  let document: vscode.TextDocument;
  let diagnostics: vscode.Diagnostic[];

  before(async () => {
    document = await open('test1.yr');
    diagnostics = await eventually(() => vscode.languages.getDiagnostics(document.uri), all => all.length > 0);
  });

  it('knows the language of a .yr file', () => assert.equal(document.languageId, 'ymir'));

  it('reports the diagnostics', () => {
    assert.ok(diagnostics.some(d => d.severity === vscode.DiagnosticSeverity.Error && d.range.start.line === 11));
  });

  it('hovers a symbol', async () => {
    const hovers = await execute<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, at(document, 'add', 1));
    const text = hovers.flatMap(h => h.contents).map(c => (c as vscode.MarkdownString).value).join();
    assert.match(text, /Adds two numbers/);
  });

  it('goes to a definition, and lists the references and the highlights', async () => {
    const position = at(document, 'add', 1);
    const definitions = await execute<(vscode.Location | vscode.LocationLink)[]>(
      'vscode.executeDefinitionProvider', document.uri, position);
    const [definition] = definitions;
    assert.equal(('range' in definition ? definition.range : definition.targetRange).start.line, 5);
    const references = await execute<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, position);
    assert.deepEqual(references.map(r => r.range.start.line).sort((a, b) => a - b), [5, 10]);
    const highlights = await execute<vscode.DocumentHighlight[]>('vscode.executeDocumentHighlights', document.uri, position);
    assert.equal(highlights.length, 2);
  });

  it('renames a symbol', async () => {
    const edit = await execute<vscode.WorkspaceEdit>(
      'vscode.executeDocumentRenameProvider', document.uri, at(document, 'add', 1), 'sum');
    assert.deepEqual(edit.get(document.uri).map(e => e.newText), ['sum', 'sum']);
  });

  it('types the tokens', async () => {
    const tokens = await execute<vscode.SemanticTokens>('vscode.provideDocumentSemanticTokens', document.uri);
    assert.ok(tokens.data.length > 0);
  });

  it('lists the symbols of the document and of the workspace', async () => {
    const symbols = await execute<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
    const names = symbols.flatMap(s => [s, ...s.children ?? []]).map(s => s.name);
    assert.ok(names.includes('add') && names.includes('main'), names.join());
    await eventually(
      () => execute<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', 'add'),
      all => all.some(s => s.name === 'add'));
  });

  it('completes a name', async () => {
    const list = await execute<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider', document.uri, at(document, 'add', 1).translate(0, 1));
    assert.ok(list.items.some(i => (typeof i.label === 'string' ? i.label : i.label.label) === 'add'));
  });

  it('formats a document', async () => {
    const edits = await execute<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', document.uri, {});
    const edit = new vscode.WorkspaceEdit();
    edit.set(document.uri, edits);
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.match(document.getText(), /pub fn add\(a: i32, b: i32\)-> i32/);
    await execute('workbench.action.files.revert');
  });

  it('fixes a local variable written to while immutable', async () => {
    const path = join(workspace, 'fixed.yr');
    writeFileSync(path, 'in fixed;\n\nfn main () {\n    let x = 1;\n    x = 2;\n}\n');
    const fixed = await open('fixed.yr');
    const errors = await eventually(() => vscode.languages.getDiagnostics(fixed.uri), all => all.length > 0);
    const actions = await eventually(
      () => execute<vscode.CodeAction[]>('vscode.executeCodeActionProvider', fixed.uri, errors[0].range),
      all => all.length > 0);
    assert.ok(actions.some(a => a.edit?.get(fixed.uri).some(e => /mut/.test(e.newText))), JSON.stringify(actions));
  });

  describe('the process of the server', function () {
    if (process.platform === 'win32') return;

    const server = join(workspace, 'server.sh');
    const starts = join(workspace, 'starts');

    /** Runs `script` as the server, counting its starts. */
    async function serve(script: string): Promise<void> {
      writeFileSync(starts, '');
      writeFileSync(server, `#!/bin/sh\necho start >> '${starts}'\n${script}\n`);
      chmodSync(server, 0o755);
      await settings().update('path', server, vscode.ConfigurationTarget.Global);
      await execute('ymir.restartServer');
    }

    const count = () => existsSync(starts) ? readFileSync(starts, 'utf8').split('\n').length - 1 : 0;

    after(() => settings().update('path', undefined, vscode.ConfigurationTarget.Global));

    it('is left stopped once out of memory', async () => {
      await serve('echo "nidhogg: out of memory" >&2\nkill -KILL $$');
      await eventually(count, n => n > 0);
      await new Promise(resolve => setTimeout(resolve, 4000));
      assert.equal(count(), 1);
    });

    it('is started again once crashed', async () => {
      await serve('exit 1');
      await eventually(count, n => n > 1);
    });

    it('is given the settings, and replaced on a restart even when it does not answer', async () => {
      await settings().update('compiledDocuments', 3, vscode.ConfigurationTarget.Global);
      const input = join(workspace, 'input');
      await serve(`echo $$ >> '${workspace}/pid'\nexec cat > '${input}'`);
      await eventually(() => existsSync(input) ? readFileSync(input, 'utf8') : '', s => s.includes('"compiledDocuments":3'));
      const pid = Number(readFileSync(join(workspace, 'pid'), 'utf8'));
      await settings().update('compiledDocuments', undefined, vscode.ConfigurationTarget.Global);
      await settings().update('path', undefined, vscode.ConfigurationTarget.Global);
      await execute('ymir.restartServer');
      await eventually(() => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      }, alive => !alive);
      await eventually(
        () => execute<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, at(document, 'add', 1)),
        hovers => hovers.length > 0);
    });
  });
});
