// A fake claude for the router host's tests (E-APPLIVE.W2). Run through a wrapper named claude
// (fakeClaude below), so ps lists it as claude. It records its argv, cwd and marker, then every input
// line, to FAKE_CLAUDE_RECORD (one JSON line each); prints a stream-json init line with its session id;
// answers each user line with one result line. A user message holding "PUT <id>" writes the draft
// .router/app/items/<id>.json and runs the real scripts/router-app.sh item put <id> in its folder;
// "EXIT <n>" exits with n; "DENY" prints a guard denial as a tool result; "SPAM <n>" prints n bytes of output. It exits when its input closes, unless
// FAKE_CLAUDE_MODE=stubborn: then it ignores that and TERM, and only KILL ends it. It exits when its
// parent is gone, so it never outlives a failed test.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createInterface } from 'node:readline';

const record = process.env.FAKE_CLAUDE_RECORD;
const stubborn = process.env.FAKE_CLAUDE_MODE === 'stubborn';
const note = (v: unknown): void => {
  if (record !== undefined) appendFileSync(record, `${JSON.stringify(v)}\n`);
};
const session = randomUUID();
note({ argv: process.argv.slice(2), cwd: process.cwd(), mode: process.env.KEEL_ROUTER_MODE ?? null, pid: process.pid });
process.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init', session_id: session, tools: ['Bash', 'Write', 'SendMessage'] })}\n`);

if (stubborn) process.on('SIGTERM', () => note({ term: true }));
const parent = process.ppid;
setInterval(() => {
  if (process.ppid !== parent) process.exit(0);
}, 200);

/** A minimal item/v1 with an answer action. */
export function draftItem(id: string): Record<string, unknown> {
  return {
    schema: 'item/v1', id, title: `Probe ${id}`, status: { word: 'Waiting', tone: 'info' }, badges: [], tags: [], text: [], links: [],
    actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Go on?', choices: ['yes', 'no'], typed: true }],
    'needs-you': true,
  };
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  note({ line });
  let content = '';
  try {
    const v = JSON.parse(line) as { message?: { content?: unknown } };
    if (typeof v.message?.content === 'string') content = v.message.content;
  } catch {
    // recorded as it came
  }
  const put = /PUT ([a-z0-9][a-z0-9-]{0,40})/.exec(content);
  if (put !== null) {
    const id = put[1] as string;
    mkdirSync(path.join('.router', 'app', 'items'), { recursive: true });
    writeFileSync(path.join('.router', 'app', 'items', `${id}.json`), JSON.stringify(draftItem(id)));
    try {
      execFileSync(path.join('scripts', 'router-app.sh'), ['item', 'put', id], { stdio: 'ignore' });
    } catch (e) {
      note({ putFailed: (e as Error).message });
    }
  }
  const exit = /EXIT (\d+)/.exec(content);
  if (exit !== null) process.exit(Number(exit[1]));
  if (content.includes('DENY')) process.stdout.write(`${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'router guard: Bash whitelist' }] } })}\n`);
  const spam = /SPAM (\d+)/.exec(content);
  if (spam !== null) {
    const n = Number(spam[1]);
    const chunk = `${JSON.stringify({ type: 'assistant', text: 'x'.repeat(1000) })}\n`;
    for (let sent = 0; sent < n; sent += chunk.length) process.stdout.write(chunk);
  }
  process.stdout.write(`${JSON.stringify({ type: 'result', session_id: session })}\n`);
});
rl.on('close', () => {
  note({ closed: true });
  if (!stubborn) process.exit(0);
});
