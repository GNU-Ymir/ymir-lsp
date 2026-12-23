import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

export type GyllirCommand = 'build' | 'run' | 'test';

/** A target of a package, its directories and its `output` relative to the one of the package. */
export interface Target {
  name: string;
  library: boolean;
  tests: boolean;
  sourceDir: string;
  testDir: string;
  /** The module of its `fn main`, `undefined` when it is the one gyllir looks for. */
  packageRoot: string | undefined;
  /** The root module of its tests. */
  testRoot: string;
  output: string;
}

/** A `__test`, `offset` being the one of its keyword, and `name` the one the test runner gives it. */
export interface Test {
  name: string;
  offset: number;
}

/** A program to debug, once `gyllir <build>` built it. */
export interface DebugTarget {
  build: string[];
  program: string;
  args: string[];
}

export const MANIFEST = 'gyllir.toml';

/** The directory of the innermost package of `file`, `undefined` outside of any. */
export function packageOf(file: string): string | undefined {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    if (existsSync(join(dir, MANIFEST))) return dir;
    if (dir === dirname(dir)) return undefined;
  }
}

/** The targets of the package `dir`: its `[targets.<name>]` tables, or the one named after it when it declares none. */
export function targetsOf(dir: string): Target[] {
  const { root, tables } = manifest(dir);
  if (tables.size === 0) {
    const name = root.get('name') ?? basename(dir);
    tables.set(name, root);
  }
  return [...tables].map(([name, entries]) => {
    const entry = (key: string) => entries.get(key) ?? root.get(key);
    return {
      name,
      library: entries.get('type') === 'library',
      tests: entries.get('tests') !== 'false',
      sourceDir: entry('source-dir') ?? 'src',
      testDir: entry('test-dir') ?? 'test',
      packageRoot: entry('package-root')?.replace(/\.yr$/, ''),
      testRoot: (entry('test-root') ?? '__test__').replace(/\.yr$/, ''),
      output: join(entry('output-dir') ?? '', entries.get('output') ?? name),
    };
  });
}

/** The executable targets of `targets` the `fn main` of `file` may be the one of, the one it is the root module of alone if any. */
export function executablesOf(file: string, dir: string, targets: Target[]): Target[] {
  const executables = targets.filter(target => !target.library);
  const roots = executables.filter(target => {
    const names = target.packageRoot === undefined ? ['main', target.name] : [target.packageRoot];
    return names.some(name => join(dir, target.sourceDir, `${name}.yr`) === file);
  });
  return roots.length > 0 ? roots : executables;
}

/** The module of `file`, `a::b` for the `a/b.yr` of a source or test directory of the package `dir`, `undefined` outside them. */
export function moduleOf(file: string, dir: string): string | undefined {
  const directories = targetsOf(dir).flatMap(target => [target.sourceDir, target.testDir]).map(name => join(dir, name));
  const [directory] = directories.filter(directory => isInside(file, directory)).sort((a, b) => b.length - a.length);
  if (directory === undefined) return undefined;
  return relative(directory, file).replace(/\.yr$/, '').split(sep).join('::');
}

/** Whether `file` is in a test directory of the package `dir`. */
export function isTestFile(file: string, dir: string): boolean {
  return targetsOf(dir).some(target => isInside(file, join(dir, target.testDir)));
}

/**
 * The tests of `text`, the content of a file of the module `module`: `module::name`, `module::name[*]` for
 * the cases of a parameterized one, and an unnamed one by its rank among the tests of the module.
 */
export function testsOf(text: string, module: string): Test[] {
  const matches = text.matchAll(/^([ \t]*(?:pub[ \t]+)?)__test\b[ \t]*([A-Za-z_]\w*)?[ \t]*(\()?/gm);
  return [...matches].map((match, rank) => ({
    name: `${module}::${match[2] ?? rank}${match[3] === undefined ? '' : '[*]'}`,
    offset: match.index + match[1].length,
  }));
}

/** The offset of the `fn main` of `text`, `undefined` without any. */
export function mainOf(text: string): number | undefined {
  const match = /^([ \t]*(?:pub[ \t]+)?)fn[ \t]+main[ \t]*\(/m.exec(text);
  return match === null ? undefined : match.index + match[1].length;
}

/** What `gyllir <command>` runs for `target` in the package `dir`, the tests of `filters` or all of them, built in debug. */
export function debugTarget(
  dir: string, target: Target, command: 'run' | 'test', args: string[], filters: string[],
): DebugTarget {
  const program = isAbsolute(target.output) ? target.output : join(dir, target.output);
  if (command === 'run') return { build: ['build', target.name], program, args };
  return {
    build: ['test', target.name, '--dry'],
    program: `${program}.test`,
    args: [...filterArguments(filters), ...args],
  };
}

export function filterArguments(filters: string[]): string[] {
  return filters.flatMap(filter => ['--filter', filter]);
}

export function isInside(file: string, directory: string): boolean {
  const path = relative(directory, file);
  return path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** The top-level entries of the manifest of the package `dir`, and the ones of its `[targets.<name>]` tables by name. */
function manifest(dir: string): { root: Map<string, string>; tables: Map<string, Map<string, string>> } {
  const root = new Map<string, string>();
  const tables = new Map<string, Map<string, string>>();
  const path = join(dir, MANIFEST);
  let table: Map<string, string> | undefined = root;
  for (const line of statSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, 'utf8').split('\n') : []) {
    const header = /^\s*\[([^[\]]+)]\s*(#.*)?$/.exec(line);
    if (header !== null) {
      const target = /^targets\.(?:"([^"]+)"|([\w-]+))$/.exec(header[1].trim());
      table = undefined;
      if (target !== null) {
        const name = target[1] ?? target[2];
        table = tables.get(name) ?? new Map();
        tables.set(name, table);
      }
      continue;
    }
    const entry = /^\s*([\w-]+)\s*=\s*(?:"([^"]*)"|(true|false))\s*(#.*)?$/.exec(line);
    if (entry !== null) table?.set(entry[1], entry[2] ?? entry[3]);
  }
  // A path target is a package of its own, with its manifest
  for (const [name, entries] of tables) if (entries.has('path')) tables.delete(name);
  return { root, tables };
}
