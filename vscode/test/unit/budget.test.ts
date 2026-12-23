import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { findExecutable, MemoryBudget } from '../../src/budget';

const GC = { NIDHOGG_MEMLIMIT: '1024M', NIDHOGG_GOGC: '50' };

describe('the memory budget', () => {
  it('starts the server alone without a budget', () => {
    for (const systemd of [true, false]) {
      assert.deepEqual(new MemoryBudget(0, systemd).commandLine('ymir-lsp'), { command: 'ymir-lsp', args: [], env: {} });
    }
  });

  it('runs the server in a scope killing it past the budget', () => {
    assert.deepEqual(new MemoryBudget(2048, true).commandLine('/opt/ymir-lsp'), {
      command: 'systemd-run',
      args: ['--user', '--scope', '--quiet', '-p', 'MemoryMax=2048M', '-p', 'MemorySwapMax=0', '/opt/ymir-lsp'],
      env: GC,
    });
  });

  it('only limits the GC without systemd', () => {
    assert.deepEqual(new MemoryBudget(2048, false).commandLine('ymir-lsp'), { command: 'ymir-lsp', args: [], env: GC });
  });

  it('tells a server killed on its budget from one crashing', () => {
    const killed = { code: null, signal: 'SIGKILL', gcOutOfMemory: false } as const;
    const aborted = { code: null, signal: 'SIGABRT', gcOutOfMemory: true } as const;
    const crashed = { code: 1, signal: null, gcOutOfMemory: false };
    assert.ok(new MemoryBudget(64, true).exceeded(killed));
    assert.ok(new MemoryBudget(64, true).exceeded({ ...crashed, code: 137 }));
    assert.ok(!new MemoryBudget(64, true).exceeded(crashed));
    assert.ok(new MemoryBudget(64, false).exceeded(aborted));
    assert.ok(!new MemoryBudget(64, false).exceeded(killed));
    assert.ok(!new MemoryBudget(0, true).exceeded({ ...killed, gcOutOfMemory: true }));
  });
});

describe('the command of the server', () => {
  let directory: string;

  before(() => {
    directory = mkdtempSync(join(tmpdir(), 'ymir-vscode-'));
    mkdirSync(join(directory, 'a', 'server'), { recursive: true });
    mkdirSync(join(directory, 'b'));
    for (const name of ['server', 'text']) writeFileSync(join(directory, 'b', name), '#!/bin/sh\n');
    chmodSync(join(directory, 'b', 'server'), 0o755);
  });

  after(() => rmSync(directory, { recursive: true }));

  it('is a name of the PATH, or a path', () => {
    const path = ['a', 'b'].map(name => join(directory, name)).join(delimiter);
    const server = join(directory, 'b', 'server');
    assert.equal(findExecutable('server', path), server);
    assert.equal(findExecutable(server, ''), server);
  });

  it('is an executable file', () => {
    const path = ['a', 'b'].map(name => join(directory, name)).join(delimiter);
    assert.equal(findExecutable('text', path), undefined);
    assert.equal(findExecutable('missing', path), undefined);
    assert.equal(findExecutable(join(directory, 'a', 'server'), ''), undefined);
  });
});
