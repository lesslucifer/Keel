// E-APPSIGN.W2's pure parts: the code-changes page's escaping (a property test over every hostile
// character), its file split and its page shell (a CSP, no script); the badge mapping; keel's K1 JSON
// read; the log, round and name-status parsers; the new fixed commands and K1's argv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeText, renderPage, splitFiles, PAGE_CSP } from '../../src/main/unit/page.ts';
import { foldRounds, parseChecks, parseFiles, parseLog, rangeOf } from '../../src/main/unit/unit.ts';
import { badgeOf, gateWords } from '../../src/shared/badges.ts';
import { argv, checksArgv, NO_EXTERNAL } from '../../src/main/commands.ts';
import type { GitFacts, Item } from '../../src/shared/contract.ts';
import { HOSTILE, hostileString, seeded } from '../support/seeded.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ok = (stdout: string, code = 0) => ({ code, stdout, stderr: '', timedOut: false, startError: null, cut: false });

test('escapeText: markup characters become entities; control, bidi, separator and zero-width characters a visible mark; tab and newline stay', () => {
  assert.equal(escapeText('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeText('a\tb\nc'), 'a\tb\nc');
  assert.equal(escapeText('\u001b'), '<span class="mark">\\u{1b}</span>');
  assert.equal(escapeText('\u202e'), '<span class="mark">\\u{202e}</span>');
  assert.equal(escapeText('\ufeff\u200b'), '<span class="mark">\\u{feff}</span><span class="mark">\\u{200b}</span>');
  assert.equal(escapeText('\ud800'), '\ufffd');
});

test('escapeText over seeded hostile text: no raw markup or hidden character survives, and only the mark spans are tags', () => {
  const rng = seeded(0x5ca1ab1e);
  const hidden = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\u2028\u2029\ufeff]/u;
  for (let i = 0; i < 2000; i++) {
    const out = escapeText(hostileString(rng, 40, [...HOSTILE, '<script>', '</pre>', '&amp;']));
    const tagless = out.replace(/<span class="mark">\\u\{[0-9a-f]+\}<\/span>/g, '');
    assert.equal(/[<>"']/.test(tagless), false, out);
    assert.equal(hidden.test(out), false, out);
    assert.equal(/&(?!(?:amp|lt|gt|quot|#39);)/.test(tagless), false, out);
  }
});

test('the page: one section per file, its CSP allows no script, a hostile diff is text, a cut answer says so', () => {
  const diff = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-<b>\n+</pre><script>alert(1)</script>\ndiff --git a/y b/y\n+y\n';
  assert.deepEqual(splitFiles(diff).map((f) => f.head), ['diff --git a/x b/x', 'diff --git a/y b/y']);
  assert.deepEqual(splitFiles(''), []);
  const html = renderPage({ wu: 'E-A.W1<i>', branch: 'wu/E-A/w1', tip: A, base: B, diff, cut: true, files: [{ status: 'M', path: 'x' }, { status: 'A', path: '<y>' }] });
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes(`content="${escapeText(PAGE_CSP)}"`));
  assert.ok(PAGE_CSP.startsWith("default-src 'none'"));
  assert.equal(/<script|<b>|<i>|<y>/.test(html), false);
  assert.equal((html.match(/<section>/g) ?? []).length, 2);
  assert.ok(html.includes('<span class="l add">+&lt;/pre&gt;&lt;script&gt;alert(1)&lt;/script&gt;</span>'));
  assert.ok(html.includes('class="cut"'));
  assert.ok(html.includes('<li>A &lt;y&gt;</li>'));
});

test('badgeOf: each verdict its tone and words, the state always in words', () => {
  assert.deepEqual(badgeOf({ id: '3·review', verdict: 'green' }), { tone: 'found', words: '3·review passes' });
  assert.deepEqual(badgeOf({ id: '3·review', verdict: 'red' }), { tone: 'missing', words: '3·review fails' });
  assert.deepEqual(badgeOf({ id: '3·review', verdict: 'waived' }), { tone: 'set', words: '3·review waived' });
  assert.deepEqual(badgeOf({ id: '2·manifest', verdict: 'exempt' }), { tone: 'set', words: '2·manifest not needed' });
  assert.match(gateWords(null, 'keel did not answer'), /could not be read: keel did not answer/);
  assert.match(gateWords('red', null), /fails/);
});

test('parseChecks reads dod-checks/v1 for the item\'s tip only; another schema, another tip, a cut or a bad check is a problem', () => {
  const doc = (o: Record<string, unknown>) => JSON.stringify({ schema: 'dod-checks/v1', tip: A, verdict: 'red', checks: [{ id: '8·manual-review', name: 'manual-review', verdict: 'red', failures: [{ check: '8·manual-review', what: 'w', fix: 'f' }], waivers: [] }], ...o });
  assert.deepEqual(parseChecks(ok(doc({}), 1), A), { verdict: 'red', problem: null, checks: [{ id: '8·manual-review', name: 'manual-review', verdict: 'red', failures: [{ what: 'w', fix: 'f' }], waivers: [] }] });
  assert.match(parseChecks(ok(doc({ schema: 'dod-checks/v2' })), A).problem ?? '', /another schema/);
  assert.match(parseChecks(ok(doc({ tip: B })), A).problem ?? '', /another tip/);
  assert.match(parseChecks(ok(doc({ checks: [{ id: 'x', verdict: 'purple' }] })), A).problem ?? '', /does not read/);
  assert.match(parseChecks({ ...ok(doc({})), cut: true }, A).problem ?? '', /cut/);
  assert.match(parseChecks({ ...ok(''), timedOut: true }, A).problem ?? '', /did not answer/);
});

test('parseLog and foldRounds: the review rounds apart, newest first; parseFiles: renames as from -> to', () => {
  const log = `${A}\x002026-11-29T10:00:00+00:00\x00fix(E-A.W1 review round 2): b\x00\n${B}\x002026-11-29T09:00:00+00:00\x00feat: a\x00\n${'c'.repeat(40)}\x002026-11-29T08:00:00+00:00\x00fix(E-A.W1 Review Round 1): c\x00`;
  const commits = parseLog(log);
  assert.deepEqual(commits.map((c) => [c.hash, c.round]), [['aaaaaaa', 2], ['bbbbbbb', null], ['ccccccc', 1]]);
  const { history, rounds } = foldRounds(commits);
  assert.deepEqual(history.map((c) => c.subject), ['feat: a']);
  assert.deepEqual(rounds.map((r) => r.n), [2, 1]);
  assert.deepEqual(parseFiles('M\0src/a\0R100\0docs/x\0docs/y\0A\0new name\0'), [
    { status: 'M', path: 'src/a' },
    { status: 'R', path: 'docs/x -> docs/y' },
    { status: 'A', path: 'new name' },
  ]);
});

test('the new fixed reads: full ids only, the diff with --no-ext-diff --no-textconv; K1\'s argv names a full tip and an epic branch only', () => {
  const diff = argv('unit-diff', { project: '/p', base: B, object: A });
  assert.deepEqual(diff.slice(-8), ['diff', ...NO_EXTERNAL, '--no-color', '-M', B, A, '--']);
  assert.deepEqual(argv('unit-log', { project: '/p', base: B, object: A }).slice(-3), [A, `^${B}`, '--']);
  assert.throws(() => argv('unit-diff', { project: '/p', base: 'HEAD', object: A }), /base must be a full object id/);
  assert.throws(() => argv('merge-base', { project: '/p', base: B, object: '--output=x' }), /full object id/);
  assert.deepEqual(checksArgv(A, 'epic/E-A'), ['verify-dod', 'wu', A, '--target', 'epic/E-A', '--no-receipt', '--json']);
  assert.throws(() => checksArgv('HEAD', 'epic/E-A'));
  assert.throws(() => checksArgv(A, 'main'));
  assert.throws(() => checksArgv(A, '--target=x'));
});

test('rangeOf: a result on a work unit branch whose tip is listed; anything else is why', () => {
  const item = { id: 'result/E-A.W1@aaaaaaa', kind: 'result', wu: 'E-A.W1', epic: 'E-A', branch: 'wu/E-A/w1', tip: 'aaaaaaa' } as Item;
  const facts = { branches: [{ name: 'wu/E-A/w1', tip: A }, { name: 'epic/E-A', tip: B }] } as GitFacts;
  assert.deepEqual(rangeOf(item, facts), { wu: 'E-A.W1', branch: 'wu/E-A/w1', tip: A, target: 'epic/E-A', targetTip: B });
  assert.equal(rangeOf(item, null), 'git was not read');
  assert.match(rangeOf({ ...item, tip: 'bbbbbbb' }, facts) as string, /tip moved/);
  assert.match(rangeOf({ ...item, branch: 'main' }, facts) as string, /not a work unit branch/);
  assert.match(rangeOf(item, { branches: [facts.branches[0]] } as GitFacts) as string, /epic branch epic\/E-A is not here/);
  assert.match(rangeOf({ ...item, kind: 'plan' }, facts) as string, /only a work unit result/);
});
