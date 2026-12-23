import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { debugTarget, executablesOf, isTestFile, mainOf, moduleOf, packageOf, targetsOf, testsOf } from '../../src/gyllir';
import { counterpartOf, createTest, locate, newTestOf } from '../../src/modules';
import { failuresOf, parseList, parseResults } from '../../src/results';

describe('a gyllir package', () => {
  let dir: string;

  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    return join(dir, path);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ymir-vscode-'));
  });

  afterEach(() => rmSync(dir, { recursive: true }));

  it('is the innermost one of a file', () => {
    write('gyllir.toml', '');
    write('core/gyllir.toml', '');
    assert.equal(packageOf(join(dir, 'src', 'main.yr')), dir);
    assert.equal(packageOf(join(dir, 'core', 'src', 'a.yr')), join(dir, 'core'));
  });

  it('is a target of its own without any declared', () => {
    write('gyllir.toml', 'name = "pkg" # its name\ntype = "library"\n[registry]\nname = "other"\n');
    assert.deepEqual(targetsOf(dir), [{
      name: 'pkg', library: true, tests: true, sourceDir: 'src', testDir: 'test', packageRoot: undefined,
      testRoot: '__test__', output: 'pkg',
    }]);
  });

  it('declares its targets in tables', () => {
    write('gyllir.toml', [
      'name = "pkg"', 'source-dir = "sources"',
      '[targets.lib]', 'type = "library"',
      '[targets."cli"]', 'source-dir = "cli"', 'output = "tool"', 'output-dir = "bin"', 'tests = false',
      '[targets.core]', 'path = "core"',
    ].join('\n'));
    const targets = targetsOf(dir);
    assert.deepEqual(targets.map(t => [t.name, t.library, t.tests, t.sourceDir, t.output]), [
      ['lib', true, true, 'sources', 'lib'],
      ['cli', false, false, 'cli', join('bin', 'tool')],
    ]);
    assert.equal(moduleOf(join(dir, 'cli', 'cli.yr'), dir), 'cli');
    assert.equal(moduleOf(join(dir, 'sources', 'a', 'b.yr'), dir), 'a::b');
    assert.equal(moduleOf(join(dir, 'tools', 'c.yr'), dir), undefined);
    assert.ok(isTestFile(join(dir, 'test', 'a.yr'), dir));
    assert.ok(!isTestFile(join(dir, 'sources', 'a.yr'), dir));
  });

  it('runs the target a main is the root of', () => {
    write('gyllir.toml', '[targets.one]\n[targets.two]\n[targets.three]\npackage-root = "other"\n');
    const targets = targetsOf(dir);
    const names = (file: string) => executablesOf(join(dir, 'src', file), dir, targets).map(target => target.name);
    assert.deepEqual(names('two.yr'), ['two']);
    assert.deepEqual(names('other.yr'), ['three']);
    assert.deepEqual(names('a.yr'), ['one', 'two', 'three']);
  });

  it('tests a module at its path, or in the tests of the directory of its root', () => {
    write('gyllir.toml', 'name = "pkg"\ntype = "library"\n');
    const pairs = [
      ['src/__lib__.yr', 'test/__test__.yr'], ['src/pkg/server.yr', 'test/server.yr'],
      ['src/a/b.yr', 'test/a/b.yr'], ['src/c/d.yr', 'test/c_test/d.yr'],
    ].map(pair => pair.map(path => write(path, '')));
    for (const [source, test] of pairs) {
      assert.equal(counterpartOf(locate(source)!), test);
      assert.equal(counterpartOf(locate(test)!), source);
    }
    assert.equal(counterpartOf(locate(write('src/pkg/other.yr', ''))!), undefined);
    assert.equal(counterpartOf(locate(write('test/lonely.yr', ''))!), undefined);
    assert.equal(locate(write('tools/x.yr', '')), undefined);
  });

  it('finds the test modules of the directories and the roots of its targets', () => {
    write('gyllir.toml', '[targets.cli]\nsource-dir = "cli/src"\ntest-dir = "cli/tests"\npackage-root = "app"\ntest-root = "all"\n');
    const pairs = [['cli/src/app.yr', 'cli/tests/all.yr'], ['cli/src/app/run.yr', 'cli/tests/run.yr']];
    for (const [source, test] of pairs.map(pair => pair.map(path => write(path, '')))) {
      assert.equal(counterpartOf(locate(source)!), test);
      assert.equal(counterpartOf(locate(test)!), source);
    }
  });

  it('creates a test module, declared up to the root of the tests', () => {
    write('gyllir.toml', 'name = "pkg"\n');
    const read = (path: string) => readFileSync(join(dir, path), 'utf8');
    const root = write('test/__test__.yr', '/** The tests */\nin __test__;\n\nmod .other;\n');
    const create = (source: string) => {
      const located = locate(write(source, ''))!;
      const file = newTestOf(located);
      createTest(located, file);
      assert.equal(counterpartOf(located), file);
      return file;
    };
    assert.equal(create('src/a/b/c.yr'), join(dir, 'test', 'a_test', 'b', 'c.yr'));
    assert.equal(create('src/a/d.yr'), join(dir, 'test', 'a_test', 'd.yr'));
    assert.match(read('test/a_test/b/c.yr'), /^use a::b::c;\n\n__test \{/);
    assert.equal(read('test/a_test/b.yr'), 'pub mod ::c;\n');
    assert.equal(read('test/a_test.yr'), 'pub mod ::d;\npub mod ::b;\n');
    assert.equal(readFileSync(root, 'utf8'), '/** The tests */\nin __test__;\n\nmod .a_test;\n\nmod .other;\n');
  });

  it('is debugged as gyllir runs it', () => {
    write('gyllir.toml', 'name = "pkg"\n');
    const [target] = targetsOf(dir);
    assert.deepEqual(debugTarget(dir, target, 'run', ['a'], []), { build: ['build', 'pkg'], program: join(dir, 'pkg'), args: ['a'] });
    assert.deepEqual(debugTarget(dir, target, 'test', [], ['a::0', 'a::b']), {
      build: ['test', 'pkg', '--dry'], program: join(dir, 'pkg.test'), args: ['--filter', 'a::0', '--filter', 'a::b'],
    });
  });
});

describe('a source', () => {
  it('names its tests as the test runner does', () => {
    const text = '__test markdown {\n}\n\n__test {\n}\n\n@parameters ((yield i for i in 0 .. 2))\npub __test cases (i: i32) {\n}\n// __test no {}\n';
    const tests = testsOf(text, 'server::hover');
    assert.deepEqual(tests.map(test => test.name), ['server::hover::markdown', 'server::hover::1', 'server::hover::cases[*]']);
    assert.ok(tests.every(test => text.startsWith('__test', test.offset)));
  });

  it('has a main', () => {
    const text = '// fn main() {}\nfn mainly() {}\n\npub fn main () {}\n';
    assert.equal(mainOf(text), text.indexOf('fn main ()'));
    assert.equal(mainOf('fn mainly() {}\n'), undefined);
  });
});

describe('the output of the tests', () => {
  const output = [
    '\t\x1b[1;32mExecuting\x1b[0m tests pkg v0.1.0', '', '[100%] 6/6, 2 failed',
    '2026-12-23 11:12:23.136 [ERROR] | test-rt::runner: failed main::bad',
    '                                | core::exception::assertion::AssertError ():',
    '                                | ╭  Stack trace :',
    '                                | ╞═ bt ╕ #1 in function core::exception::panicking::catchPanic',
    '                                | │     ╘═> /bootstrap/midgard/core/exception/panicking.yr:107',
    '                                | ╞═ bt ╕ #2 in function main::__test::bad (...)',
    '                                | │     ╘═> /pkg/src/main.yr:9',
    '                                | ╰',
    '\x1b[1;33m---- output of main::bad ----\x1b[0m', 'out',
    '2026-12-23 11:12:23.157 [ERROR] | test-rt::runner: failed main::cases[1]',
    '                                | boom',
  ].join('\n');
  const summary = '\n\x1b[1;31m6 tests\x1b[0m: \x1b[1;32m4 passed\x1b[0m, \x1b[1;31m2 failed\x1b[0m in 20ms\n';

  it('reports the failures', () => {
    const results = parseResults(output + summary, '/pkg');
    assert.ok(results.complete);
    assert.deepEqual(failuresOf('main::bad', results), [
      { name: 'main::bad', message: 'core::exception::assertion::AssertError ():', file: '/pkg/src/main.yr', line: 9 },
    ]);
    assert.deepEqual(failuresOf('main::cases[*]', results), [{ name: 'main::cases[1]', message: 'boom' }]);
    assert.deepEqual(failuresOf('main::0', results), []);
  });

  it('is incomplete without its summary', () => assert.ok(!parseResults(output, '/pkg').complete));

  it('lists the tests', () => {
    const list = '\t\x1b[1;32mExecuting\x1b[0m tests pkg v0.1.0\n\n\nmain::0\na::b::cases[*]\n';
    assert.deepEqual([...parseList(list)], ['main::0', 'a::b::cases[*]']);
  });
});
