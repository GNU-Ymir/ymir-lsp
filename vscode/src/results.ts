import { isAbsolute, join } from 'node:path';
import { isInside } from './gyllir';

/** A test that failed, `file` and `line`, from 1, being the innermost frame of its stack in its package. */
export interface Failure {
  name: string;
  message: string;
  file?: string;
  line?: number;
}

export interface Results {
  failures: Failure[];
  /** Whether the test runner ran to its end. */
  complete: boolean;
}

/** The results `output`, the one of the test runner of the package `dir`, reports. */
export function parseResults(output: string, dir: string): Results {
  const failures: Failure[] = [];
  let failure: Failure | undefined;
  let inStack = false;
  let complete = false;
  for (const line of withoutColors(output).split(/\r?\n/)) {
    const failed = /\btest-rt::runner: failed (.+)$/.exec(line);
    if (failed !== null) {
      failure = { name: failed[1].trim(), message: '' };
      failures.push(failure);
      inStack = false;
      continue;
    }
    if (/^\d+ tests: \d+ passed, \d+ failed\b/.test(line)) complete = true;
    const detail = /^\s+\| (.*)$/.exec(line);
    if (detail === null) failure = undefined;
    if (failure === undefined || detail === null) continue;
    if (/^╭\s+Stack trace/.test(detail[1])) inStack = true;
    if (!inStack) failure.message += (failure.message === '' ? '' : '\n') + detail[1];
    const frame = /╘═> (.+\.yr):(\d+)$/.exec(detail[1]);
    if (frame === null || failure.file !== undefined) continue;
    const file = isAbsolute(frame[1]) ? frame[1] : join(dir, frame[1]);
    if (isInside(file, dir)) Object.assign(failure, { file, line: Number(frame[2]) });
  }
  return { failures, complete };
}

/** The failures of the test `name`, the ones of each of its cases for a parameterized one. */
export function failuresOf(name: string, results: Results): Failure[] {
  if (!name.endsWith('[*]')) return results.failures.filter(failure => failure.name === name);
  const prefix = name.slice(0, -'*]'.length);
  return results.failures.filter(failure => failure.name.startsWith(prefix));
}

/** The names of the tests `gyllir test --list` lists. */
export function parseList(output: string): Set<string> {
  return new Set(withoutColors(output).split(/\r?\n/).filter(line => /^\w+(::\w+)+(\[\*])?$/.test(line)));
}

export function withoutColors(text: string): string {
  return text.replace(/\x1b\[[\d;]*m/g, '');
}
