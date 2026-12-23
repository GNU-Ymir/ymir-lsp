import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';

/** A program to run, `env` being added to the environment. */
export interface CommandLine {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** How a process ended, `gcOutOfMemory` when its GC reported running out of memory. */
export interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  gcOutOfMemory: boolean;
}

/** What the GC of midgard writes before aborting when the system gives it no more memory. */
export const GC_OUT_OF_MEMORY = 'nidhogg: out of memory';

/** The exit code of a process killed by SIGKILL, as a shell reports it. */
const KILLED = 128 + 9;

/**
 * The memory the language server may use, in MiB, `0` for no limit. Its GC aims at half of it, and a
 * systemd user scope kills the server past it, without letting it swap.
 */
export class MemoryBudget {
  constructor(
    readonly mebibytes: number,
    private readonly systemd: boolean = systemdUserSession(),
  ) {}

  /** The command running `server` under the budget. */
  commandLine(server: string): CommandLine {
    if (this.mebibytes <= 0) return { command: server, args: [], env: {} };
    const env = { NIDHOGG_MEMLIMIT: `${Math.floor(this.mebibytes / 2)}M`, NIDHOGG_GOGC: '50' };
    if (!this.systemd) return { command: server, args: [], env };
    const limits = ['-p', `MemoryMax=${this.mebibytes}M`, '-p', 'MemorySwapMax=0'];
    return { command: 'systemd-run', args: ['--user', '--scope', '--quiet', ...limits, server], env };
  }

  /** Whether a server that ended on `exit` was stopped by the budget. */
  exceeded(exit: Exit): boolean {
    if (this.mebibytes <= 0) return false;
    return this.systemd ? exit.signal === 'SIGKILL' || exit.code === KILLED : exit.gcOutOfMemory;
  }
}

/** Whether `systemd-run --user` can start a scope, a systemd user manager running. */
export function systemdUserSession(): boolean {
  const runtime = process.env.XDG_RUNTIME_DIR;
  return process.platform === 'linux' && runtime !== undefined
    && findExecutable('systemd-run') !== undefined && existsSync(join(runtime, 'systemd', 'private'));
}

/** The path of `command`, a path or a name looked up in `path`, `undefined` if it is not an executable. */
export function findExecutable(command: string, path: string = process.env.PATH ?? ''): string | undefined {
  const extensions = process.platform === 'win32' ? ['', '.exe'] : [''];
  const candidates = /[\\/]/.test(command)
    ? [resolve(command)]
    : path.split(delimiter).filter(directory => directory !== '').map(directory => join(directory, command));
  return candidates.flatMap(file => extensions.map(extension => file + extension)).find(isExecutable);
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
