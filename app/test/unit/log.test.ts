// The unpackaged run's trace (main/log.ts; E-APPSIGN.W4, the owner's live check): on when unpackaged or with
// KEEL_APP_LOG=1, off in the packaged app; one line per call, prefixed and timed, no control character.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { makeLog, traceValue } from '../../src/main/log.ts';

const at = () => new Date('2026-11-29T12:34:56.789Z');

test('the trace is on unpackaged or with KEEL_APP_LOG=1, off packaged; each line one line, no control character', () => {
  const out: string[] = [];
  makeLog(false, {}, (s) => out.push(s), at)('request run.sign {"item":"x"}\n[keel forged]\u001b[31m');
  assert.deepEqual(out, ['[keel 12:34:56.789] request run.sign {"item":"x"} [keel forged] [31m\n']);
  makeLog(true, {}, (s) => out.push(s), at)('quiet');
  assert.equal(out.length, 1);
  makeLog(true, { KEEL_APP_LOG: '1' }, (s) => out.push(s), at)('loud');
  assert.equal(out.at(-1), '[keel 12:34:56.789] loud\n');
});

test("the terminal Vite config has its own pre-bundle cache and pre-bundles xterm.js, so two dev servers never serve each other's stale deps", () => {
  const text = readFileSync(path.join(import.meta.dirname, '..', '..', 'vite.terminal.config.ts'), 'utf8');
  assert.match(text, /cacheDir: TERMINAL_CACHE_DIR/);
  assert.match(text, /TERMINAL_CACHE_DIR = path\.join\(app, 'node_modules', '\.vite-terminal'\)/);
  assert.match(text, /optimizeDeps: \{ include: TERMINAL_PREBUNDLED \}/);
  assert.match(text, /TERMINAL_PREBUNDLED = \['@xterm\/xterm', '@xterm\/addon-fit', '@xterm\/addon-web-links'\]/);
  assert.doesNotMatch(readFileSync(path.join(import.meta.dirname, '..', '..', 'vite.renderer.config.ts'), 'utf8'), /\.vite-terminal/);
});

test('the terminal page carries a notice that stays when its script never runs, and the script replaces it as text', () => {
  const root = path.join(import.meta.dirname, '..', '..', 'src', 'terminal');
  assert.match(readFileSync(path.join(root, 'index.html'), 'utf8'), /<p id="status">Keel's terminal page has not started\. If this stays, its script or one of its modules did not load/);
  const main = readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.match(main, /status\.textContent = text/);
  assert.match(main, /its bridge \(window\.keelTerm, the terminal preload\) is missing/);
  assert.match(main, /sending the first size/);
});

test('epic review round 1 nit (index.ts:505): the trace prints any value without throwing - a cycle, a BigInt, undefined - and cuts it', () => {
  const cyc: Record<string, unknown> = {};
  cyc.self = cyc;
  assert.equal(traceValue(cyc), '[unprintable: TypeError]');
  assert.equal(traceValue({ n: 1n }), '[unprintable: TypeError]');
  assert.equal(traceValue(undefined), '[unprintable: no JSON form]');
  assert.equal(traceValue({ a: 'x'.repeat(600) }).length, 500);
  assert.equal(traceValue(['p', 1]), '["p",1]');
});
