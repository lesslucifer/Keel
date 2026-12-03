// E-APPWORK.W2: the two rule pages say what the app does with the router's workers - docs/local-app.html's Workers
// section (the states, the as-of note, Attach typed and never run, worker text plain) and docs/app-contract.html's
// workers.attach block (its two slots, the store keys and their one writer). Staged with those pages for the owner's
// rule commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const DOCS = path.join(import.meta.dirname, '..', '..', '..', 'docs');

test('the rule pages say it: local-app.html\'s Workers section (Attach typed, never run; the as-of note; the first 8 hex, E-APPRUN.W1) and app-contract.html\'s workers.attach row with its two slots', () => {
  const local = readFileSync(path.join(DOCS, 'local-app.html'), 'utf8');
  const section = local.slice(local.indexOf('<h2 id="workers">'));
  assert.ok(local.includes('<h2 id="workers">'), 'local-app.html has a Workers section');
  for (const words of ['Attach', 'never presses Return', 'as of', 'busy', 'idle', 'waits on you', 'stuck', '15 minutes', 'plain text']) assert.ok(section.toLowerCase().includes(words.toLowerCase()), `local-app.html's Workers section says "${words}"`);
  const contract = readFileSync(path.join(DOCS, 'app-contract.html'), 'utf8');
  const row = contract.slice(contract.indexOf('data-c="workers-attach"'));
  assert.ok(contract.includes('data-c="workers-attach"'), 'app-contract.html has the workers.attach block');
  for (const words of ['workers.attach', 'project', 'name', 'claude attach', 'worker/&lt;name&gt;', 'worker/&lt;name&gt;/report']) assert.ok(row.includes(words), `app-contract.html's workers.attach block says "${words}"`);
  // E-APPRUN.W1: Attach types the session's first 8 hex, the id claude attach takes: both rule pages say so.
  assert.ok(row.includes('first 8 hex'), 'app-contract.html\'s workers.attach block says Attach types the session\'s first 8 hex');
  assert.ok(contract.slice(contract.indexOf('<tr data-kind="attach">')).split('</tr>')[0]?.includes('first 8 hex'), 'app-contract.html\'s attach row says first 8 hex');
  assert.ok(section.includes('first 8 hex'), 'local-app.html\'s Workers section says first 8 hex');
  assert.ok(/<td>K13<\/td><td>[^<]*<code>claude attach &lt;id&gt;<\/code>, the id the first 8 hex/.test(local), 'local-app.html\'s K13 says the id is the first 8 hex');
});
