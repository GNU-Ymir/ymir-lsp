import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isInside, packageOf, type Target, targetsOf } from './gyllir';

/** A module in a source directory of its package, or in a test one, `path` being its segments under `directory`. */
interface Located {
  dir: string;
  target: Target;
  test: boolean;
  directory: string;
  path: string[];
}

/** The module of the innermost directory of a target holding `file`, `undefined` outside them. */
export function locate(file: string): Located | undefined {
  const dir = file.endsWith('.yr') ? packageOf(file) : undefined;
  if (dir === undefined) return undefined;
  const all = targetsOf(dir).flatMap(target => [false, true].map(test => {
    const directory = join(dir, test ? target.testDir : target.sourceDir);
    return { dir, target, test, directory, path: relative(directory, file).split(sep) };
  }));
  return all.filter(({ directory }) => isInside(file, directory)).sort((a, b) => b.directory.length - a.directory.length)[0];
}

/** The test module of a module, or the module a test module tests, `undefined` if there is none. */
export function counterpartOf({ dir, target, test, path }: Located): string | undefined {
  const other = join(dir, test ? target.sourceDir : target.testDir);
  const candidates = test ? sourceCandidates(target, path, other) : testCandidates(target, path);
  return candidates.map(candidate => join(other, ...candidate)).find(isFile);
}

/** Where the module `path` can be tested: at the same path, or in the tests of the directory of the package root. */
function testCandidates(target: Target, path: string[]): string[][] {
  if (path.length === 1) return isRoot(target, path[0]) ? [[`${target.testRoot}.yr`]] : [path];
  return [path, path.slice(1), [`${path[0]}_test`, ...path.slice(1)]];
}

/** What the test module `path` can test, among the modules of `sources`. */
function sourceCandidates(target: Target, path: string[], sources: string): string[][] {
  if (path.length === 1 && path[0] === `${target.testRoot}.yr`) return rootsOf(target).map(root => [`${root}.yr`]);
  const directories = existsSync(sources) ? readdirSync(sources).filter(name => !isFile(join(sources, name))).sort() : [];
  const suffixed = path.length > 1 && path[0].endsWith('_test') ? [[path[0].slice(0, -'_test'.length), ...path.slice(1)]] : [];
  return [path, ...suffixed, ...directories.map(directory => [directory, ...path])];
}

/** The names the root module of `target` can have. */
export function rootsOf(target: Target): string[] {
  if (target.packageRoot !== undefined) return [target.packageRoot];
  return [target.library ? '__lib__' : 'main', target.name];
}

function isRoot(target: Target, name: string): boolean {
  return rootsOf(target).some(root => name === `${root}.yr`);
}

/** The path of the test module to create for a module without any. */
export function newTestOf({ dir, target, path }: Located): string {
  return join(dir, target.testDir, ...testCandidates(target, path).at(-1)!);
}

/** Creates `file`, the test module of the module `located`, declared by the modules above it up to the root of the tests. */
export function createTest({ dir, target, path }: Located, file: string): void {
  const tests = join(dir, target.testDir);
  const root = join(tests, `${target.testRoot}.yr`);
  const module = path.join('::').replace(/\.yr$/, '');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `use ${module};\n\n__test {\n    assert(false);\n}\n`, { flag: 'wx' });
  for (let child = file; child !== root;) {
    const parent = dirname(child) === tests ? root : `${dirname(child)}.yr`;
    declare(parent, basename(child, '.yr'), parent === root);
    child = parent;
  }
}

/** Declares the module `name` in `file`, created if missing: a sibling of the root module, a submodule of any other. */
function declare(file: string, name: string, root: boolean): void {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (new RegExp(`^[ \\t]*(pub[ \\t]+)?mod[ \\t]+(::|\\.)([\\w:]+::)?${name}[ \\t]*;`, 'm').test(text)) return;
  const declaration = root ? `mod .${name};\n` : `pub mod ::${name};\n`;
  // After the 'in' that names the module, the documentation above it included
  const header = /^(?:\s|\/\/.*|\/\*[^]*?\*\/)*in[ \t]+[\w:]+[ \t]*;[ \t]*\n/.exec(text)?.[0] ?? '';
  const rest = text.slice(header.length);
  const gap = header === '' || rest.startsWith('\n') ? '' : '\n';
  writeFileSync(file, header === '' ? declaration + rest : `${header}\n${declaration}${gap}${rest}`);
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}
