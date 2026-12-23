import { join } from 'node:path';
import Mocha from 'mocha';

/** Runs the tests of the suites of `SUITES`, or all of them, in the extension host. */
export function run(): Promise<void> {
  const mocha = new Mocha({ timeout: 60_000 });
  for (const name of (process.env.SUITES || 'extension,gyllir').split(',')) mocha.addFile(join(__dirname, `${name}.test.js`));
  return new Promise((resolve, reject) => {
    mocha.run(failures => failures === 0 ? resolve() : reject(new Error(`${failures} tests failed`)));
  });
}
