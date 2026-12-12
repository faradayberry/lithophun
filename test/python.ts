// SR-26: the read-back tests run tools/readback.py, an independent reader of
// the written files in Python's standard library. Where no Python 3 is found
// (as in the container's test stage), they report as skipped and say why.

import { spawnSync } from 'node:child_process';

/** The Python 3 command, or null when none is found: `python` first, then `python3`. */
export const PYTHON: string | null = (() => {
  for (const command of ['python', 'python3']) {
    const run = spawnSync(command, ['-I', '-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (run.error === undefined && run.status === 0 && run.stdout.trim() === '3') return command;
  }
  return null;
})();

/** The `skip` option of a read-back test: false with Python, or the reason it is skipped. */
export const SKIP_WITHOUT_PYTHON: false | string = PYTHON ? false : 'no Python 3 was found (python or python3), so tools/readback.py cannot read the files back';
