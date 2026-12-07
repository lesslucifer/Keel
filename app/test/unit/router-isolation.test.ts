// E-APPBUNDLE.W4: the router scripts find their project through git from the working directory, so a test that runs one
// (app/test and app/e2e) with the working directory it inherited would reach the real checkout's .router/ store. Every call of the script in a
// test names its folder: `cwd`, or a script path relative to the folder the caller already stands in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

function sources(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

test('no test runs router-app.sh, or a copy of it, without a working directory of its own', () => {
  const bad: string[] = [];
  for (const f of [...sources(path.join(import.meta.dirname, '..')), ...sources(path.join(import.meta.dirname, '..', '..', 'e2e'))]) {
    if (f === import.meta.filename) continue;
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/\b(execFileSync|execFile|spawnSync|spawn)\(/.test(line)) return;
      const call = lines.slice(i, i + 8).join('\n').split(/\n\s*\n|;\s*$/m)[0] ?? '';
      if (line.includes("'chmod'")) return;
      // the script by name, or held in a variable called `script`
      if (!call.includes("'router-app.sh'") && !/\b(execFileSync|execFile|spawnSync|spawn)\(script\b/.test(line)) return;
      // a relative script path runs in the folder the caller stands in (the fake claude, started in its project)
      if (/path\.join\('scripts', 'router-app\.sh'\)/.test(call)) return;
      if (!/\bcwd\b/.test(lines.slice(i, i + 8).join('\n'))) bad.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, []);
});
