// The owner's inbox, the app's side (E-APPTALK.W3, DEC-90): main/router/inbox.ts writes each checked owner line as
// one file in <router folder>/inbox/, reads where a file stands (waiting, read, refused, gone), keeps read/ and
// refused/ to 200 each, and says whether the router's inbox watch listens (.listening). The reader is the real
// scripts/router-app.sh inbox wait (tests/suite/router_app_inbox.rs and app/test/integration/inbox-run.serial.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { ARMED_GRACE_MS, INBOX_KEPT, INBOX_MAX_AGE_MS, INBOX_NAME, inboxArmed, inboxMark, inboxName, inboxOf, trimInbox, writeInbox } from '../../src/main/router/inbox.ts';
import { tempDir } from '../support/fs.ts';

/** A router folder as the app makes it: <app>/router/<key>, both 0700. */
function folder(t: { after: (fn: () => void) => void }): string {
  const app = tempDir(t, 'inbox');
  const f = path.join(app, 'router', '0123456789ab');
  mkdirSync(f, { recursive: true, mode: 0o700 });
  chmodSync(path.join(app, 'router'), 0o700);
  chmodSync(f, 0o700);
  return f;
}

const mode = (p: string): number => lstatSync(p).mode & 0o777;

test('a name is the time in 13 ms digits, a or m, and 8 hex; the one grammar', () => {
  assert.equal(inboxName('a', 1764666000123, '0123abcd'), '1764666000123-a-0123abcd.line');
  assert.equal(inboxName('m', 5, 'ffffffff'), '0000000000005-m-ffffffff.line');
  assert.equal(inboxName('r', 1764666000123, '0123abcd'), '1764666000123-r-0123abcd.line');
  assert.ok(INBOX_NAME.test(inboxName('a')));
  for (const bad of ['1764666000123-x-0123abcd.line', '1764666000123-a-0123ABCD.line', '../1764666000123-a-0123abcd.line', '.listening', '176466600012-a-0123abcd.line']) assert.equal(INBOX_NAME.test(bad), false, bad);
});

test('writeInbox makes the inbox 0700, writes the line and one newline as a 0600 file, and leaves no temp file', (t) => {
  const f = folder(t);
  const name = writeInbox(f, 'a', 'Owner (app): plan go: Yes');
  assert.ok(INBOX_NAME.test(name) && name.includes('-a-'));
  const inbox = inboxOf(f);
  assert.equal(mode(inbox), 0o700);
  assert.equal(mode(path.join(inbox, name)), 0o600);
  assert.equal(readFileSync(path.join(inbox, name), 'utf8'), 'Owner (app): plan go: Yes\n');
  assert.deepEqual(readdirSync(inbox), [name], 'no .new- file left');
  const ms = Number(name.slice(0, 13));
  assert.ok(Math.abs(ms - Date.now()) < 5000, 'named by the wall clock');
  assert.ok(writeInbox(f, 'm', 'Owner (app): message m1: hi').includes('-m-'));
  const out = '/co/.router/out/item-act-20261204T090000Z.log';
  const body = `App: run item act started: output ${out}\n| a line\n| Owner (app): not his word`;
  const run = writeInbox(f, 'r', body);
  assert.ok(run.includes('-r-'));
  assert.equal(readFileSync(path.join(inbox, run), 'utf8'), `${body}\n`);
});

test('writeInbox refuses a line that is not one clean line, and writes nothing', (t) => {
  const f = folder(t);
  for (const bad of ['', 'two\nlines', 'a\rb', 'bell\u0007', 'bidi ‮', 'zero ​ width']) {
    assert.throws(() => writeInbox(f, 'm', bad), /not one clean line/, JSON.stringify(bad));
  }
  // A run's body: eleven lines at most, tail lines "| " and 200 characters in all, no owner line first.
  const out = '/co/.router/out/o.log';
  for (const bad of [
    '',
    'Owner (app): item act: yes',
    `App: run item act started: output ${out}\nnot a tail`,
    `App: run item act started: output ${out}\n| ${'x'.repeat(201)}`,
    // 201 characters with its "| ": router-app.sh's run_body takes 200 on the whole line (epic review round 1).
    `App: run item act started: output ${out}\n| ${'x'.repeat(199)}`,
    `App: run item act started: output ${out}\n` + `| x\n`.repeat(11),
    `App: run Item act started: output ${out}`,
    'App: run item act ended: maybe exit 0 after 1s; output /co/.router/out/o.log',
    'App: run item act started: output /tmp/o.log',
  ]) assert.throws(() => writeInbox(f, 'r', bad), /not one the inbox takes/, JSON.stringify(bad));
  assert.equal(lstatSync(inboxOf(f), { throwIfNoEntry: false }), undefined, 'not even the folder');
});

test('writeInbox refuses a symlinked inbox or router folder, one open to others, and writes nothing there', (t) => {
  const f = folder(t);
  const elsewhere = path.join(path.dirname(path.dirname(f)), 'elsewhere');
  mkdirSync(elsewhere, { mode: 0o700 });
  symlinkSync(elsewhere, inboxOf(f));
  assert.throws(() => writeInbox(f, 'm', 'Owner (app): message m1: hi'), /is a symlink/);
  assert.deepEqual(readdirSync(elsewhere), []);

  const g = folder(t);
  const real = `${g}-real`;
  renameSync(g, real);
  symlinkSync(real, g);
  assert.throws(() => writeInbox(g, 'm', 'Owner (app): message m1: hi'), /is a symlink/);
  assert.deepEqual(readdirSync(real), []);

  const h = folder(t);
  chmodSync(h, 0o755);
  assert.throws(() => writeInbox(h, 'm', 'Owner (app): message m1: hi'), /is not 0700/);
  chmodSync(h, 0o700);
  chmodSync(path.dirname(h), 0o777);
  assert.throws(() => writeInbox(h, 'm', 'Owner (app): message m1: hi'), /can be written by others/);
});

test('inboxMark: waiting in the inbox, read at its move, refused with the wait\'s why, gone otherwise', (t) => {
  const f = folder(t);
  const inbox = inboxOf(f);
  const name = writeInbox(f, 'a', 'Owner (app): plan go: Yes');
  assert.deepEqual(inboxMark(f, name), { file: name, state: 'waiting', at: null, why: null });
  mkdirSync(path.join(inbox, 'read'), { mode: 0o700 });
  renameSync(path.join(inbox, name), path.join(inbox, 'read', name));
  const read = inboxMark(f, name);
  assert.equal(read.state, 'read');
  assert.ok(read.at !== null && !Number.isNaN(Date.parse(read.at)));

  const other = writeInbox(f, 'm', 'Owner (app): message m2: hi');
  mkdirSync(path.join(inbox, 'refused'), { mode: 0o700 });
  renameSync(path.join(inbox, other), path.join(inbox, 'refused', other));
  writeFileSync(path.join(inbox, 'refused', `${other}.why`), 'it was written more than 30 minutes ago: send it again\n', { mode: 0o600 });
  assert.deepEqual({ ...inboxMark(f, other), at: null }, { file: other, state: 'refused', at: null, why: 'it was written more than 30 minutes ago: send it again' });
  // A why that is not a small clean 0600 file says only that the check refused it.
  writeFileSync(path.join(inbox, 'refused', `${other}.why`), 'bad ‮ why\n', { mode: 0o600 });
  assert.equal(inboxMark(f, other).why, "the router's check refused it");
  chmodSync(path.join(inbox, 'refused', `${other}.why`), 0o644);
  assert.equal(inboxMark(f, other).why, "the router's check refused it");

  assert.equal(inboxMark(f, '1764666000000-a-00000000.line').state, 'gone');
  assert.equal(inboxMark(f, '../x').state, 'gone', 'never a path');
});

test('inboxMark ends (review round 1, I4 and I5): a file no watch took within 30 minutes reads refused, and gone says why', (t) => {
  const f = folder(t);
  const now = Date.now();
  const name = writeInbox(f, 'a', 'Owner (app): plan go: Yes', now);
  assert.equal(inboxMark(f, name, now + 31 * 60_000 - 1).state, 'waiting', 'the wait may still take it in its last poll');
  assert.deepEqual(inboxMark(f, name, now + 31 * 60_000 + 1), { file: name, state: 'refused', at: null, why: 'no inbox watch read it within 30 minutes: send it again' });
  rmSync(path.join(inboxOf(f), name));
  assert.deepEqual(inboxMark(f, name, now), { file: name, state: 'gone', at: null, why: "it left your router's inbox unread: send it again" });
});

test('trimInbox keeps the newest 200 of read/ and of refused/, a .why going with its file', (t) => {
  const f = folder(t);
  const inbox = inboxOf(f);
  for (const sub of ['read', 'refused']) mkdirSync(path.join(inbox, sub), { recursive: true, mode: 0o700 });
  const names = Array.from({ length: INBOX_KEPT + 3 }, (_, i) => inboxName('a', 1764666000000 + i, '0000abcd'));
  for (const n of names) {
    writeFileSync(path.join(inbox, 'read', n), 'x\n');
    writeFileSync(path.join(inbox, 'refused', n), 'x\n');
    writeFileSync(path.join(inbox, 'refused', `${n}.why`), 'why\n');
  }
  trimInbox(f);
  assert.deepEqual(readdirSync(path.join(inbox, 'read')).sort(), names.slice(3));
  assert.deepEqual(readdirSync(path.join(inbox, 'refused')).filter((n) => n.endsWith('.line')).sort(), names.slice(3));
  assert.equal(readdirSync(path.join(inbox, 'refused')).filter((n) => n.endsWith('.why')).length, INBOX_KEPT);
});

test('inboxArmed: a live pid with its start time, or a wait that ended under 10 minutes ago; anything else is not armed', async (t) => {
  const f = folder(t);
  const inbox = inboxOf(f);
  mkdirSync(inbox, { mode: 0o700 });
  const mark = path.join(inbox, '.listening');
  const put = (v: unknown, m = 0o600) => {
    writeFileSync(mark, typeof v === 'string' ? v : JSON.stringify(v), { mode: m });
    chmodSync(mark, m);
  };
  const startOf = async (pid: number) => (pid === process.pid ? 'Wed Dec 2 10:00:00 2026' : null);
  const now = Date.now();
  assert.equal(await inboxArmed(f, startOf, now), false, 'no mark');
  put({ pid: process.pid, started: 'Wed Dec 2 10:00:00 2026', since: Math.floor(now / 1000) });
  assert.equal(await inboxArmed(f, startOf, now), true, 'it waits');
  put({ pid: process.pid, started: 'Tue Dec 1 10:00:00 2026', since: 1 });
  assert.equal(await inboxArmed(f, startOf, now), false, 'another process now holds that pid');
  put({ pid: process.pid, ended: Math.floor(now / 1000) - 60 });
  assert.equal(await inboxArmed(f, startOf, now), true, 'ended a minute ago: the router re-arms after a wake');
  put({ pid: process.pid, ended: Math.floor((now - ARMED_GRACE_MS) / 1000) - 1 });
  assert.equal(await inboxArmed(f, startOf, now), false, 'ended over 10 minutes ago');
  put({ pid: process.pid, started: 'Wed Dec 2 10:00:00 2026' }, 0o644);
  assert.equal(await inboxArmed(f, startOf, now), false, 'not 0600');
  put('not json');
  assert.equal(await inboxArmed(f, startOf, now), false);
  put({ pid: -1, started: 'x' });
  assert.equal(await inboxArmed(f, startOf, now), false);
  put({ pid: process.pid, started: 'Wed Dec 2 10:00:00 2026', pad: 'x'.repeat(600) });
  assert.equal(await inboxArmed(f, startOf, now), false, 'over its cap');
  const real = path.join(inbox, 'real-mark');
  writeFileSync(real, JSON.stringify({ pid: process.pid, started: 'Wed Dec 2 10:00:00 2026' }), { mode: 0o600 });
  renameSync(mark, `${mark}.old`);
  symlinkSync(real, mark);
  assert.equal(await inboxArmed(f, startOf, now), false, 'a symlink');
});

test('epic review round 1, I1: the app\'s age limit (INBOX_MAX_AGE_MS) is the one scripts/router-app.sh inbox wait refuses past, and its words name the same minutes', () => {
  const script = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'scripts', 'router-app.sh'), 'utf8');
  const limits = [...script.matchAll(/if \[ "\$age" -gt (\d+) \]; then inbox_refuse "\$f" "\$name" "it was written more than (\d+) minutes ago/g)];
  assert.equal(limits.length, 1, 'inbox_take holds exactly one age refusal');
  const [, secs, minutes] = limits[0] as RegExpExecArray;
  assert.equal(Number(secs) * 1000, INBOX_MAX_AGE_MS, 'the script\'s seconds and the app\'s INBOX_MAX_AGE_MS differ');
  assert.equal(Number(minutes) * 60_000, INBOX_MAX_AGE_MS, 'the refusal\'s words and the app\'s INBOX_MAX_AGE_MS differ');
});
