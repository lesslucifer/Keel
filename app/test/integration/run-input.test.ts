// E-APPRUN.W3, rule 3 (input closed): the argv terminal/views.ts spawns really closes stdin. A command that
// reads (cat) gets EOF at once through the fixed sh wrapper, whatever bytes the pty's writer had, and the same
// holds for a free line's login shell (review round 1, finding 5). Real /bin/sh, no pty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closedLineArgs, closedProgramArgv } from '../../src/main/run/values.ts';

test('a program run with its input closed reads EOF at once: cat prints nothing of what the tty would have held', () => {
  const a = closedProgramArgv('/bin/cat', []);
  const r = spawnSync(a.program, a.args, { input: 'typed by a pty\n', encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('the wrapper keeps each argument whole (no expansion): printf gets $HOME and ; as plain words', () => {
  const a = closedProgramArgv('/bin/sh', ['-c', 'printf "%s|" "$@"', '_', '$HOME', ';', 'rm']);
  const r = spawnSync(a.program, a.args, { encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '$HOME|;|rm|');
});

test('a free line\'s login shell has its input closed too: cat there prints nothing', () => {
  const r = spawnSync('/bin/sh', closedLineArgs('cat'), { input: 'typed\n', encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});
