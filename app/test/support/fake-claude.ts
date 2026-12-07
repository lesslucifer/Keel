// A fake claude for the router host's tests (E-APPLIVE.W2). Run through a wrapper named claude
// (fakeClaude below), so ps lists it as claude. It records its argv, cwd and marker, then every input
// line, to FAKE_CLAUDE_RECORD (one JSON line each); prints a stream-json init line with its session id;
// answers each user line with one result line. A user message holding "PUT <id>" writes the draft
// .router/app/items/<id>.json and runs the real scripts/router-app.sh item put <id> in its folder;
// "EXIT <n>" exits with n; "DENY" prints a guard denial as a tool result; "SPAM <n>" prints n bytes of output. It exits when its input closes, unless
// FAKE_CLAUDE_MODE=stubborn: then it ignores that and TERM, and only KILL ends it. It exits when its
// parent is gone, so it never outlives a failed test.
// As the real claude -p in stream-json, it prints its init line only after its first input line (W4 review I1).
// E-APPLIVE.W4, the script mode (FAKE_CLAUDE_SCRIPT=<json file>, a FakeScript): on the app's start signal
// (START_TEXT, the host's first line) it runs scripts/router-app.sh start <its -n name>, writes each start item
// as its draft and puts it, waits until the release file exists (the catch-up's banner: the test writes it once
// it has seen the banner), then sync end; on a user line whose content equals one of the script's `on` lines
// it dels, then puts, the items that step names. Every other mode is unchanged.
// E-APPTALK.W1 (A24): FAKE_CLAUDE_STDERR=<text> is written to its error output as it starts; with
// FAKE_CLAUDE_MODE=die it then exits 1 at once, before any input; with FAKE_CLAUDE_MODE=mute it prints nothing
// on its output until a user line holds SPEAK, as a claude waiting on something would.
// E-APPTALK.W2 (A28): the owner's message "Owner (app): message <id>: ... REPLY ..." is answered as the router's
// recipe says, with an item reply-<id> (status word reply, needs-you false) put by the real script.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createInterface } from 'node:readline';

const record = process.env.FAKE_CLAUDE_RECORD;
const stubborn = process.env.FAKE_CLAUDE_MODE === 'stubborn';
let mute = process.env.FAKE_CLAUDE_MODE === 'mute';
const note = (v: unknown): void => {
  if (record !== undefined) appendFileSync(record, `${JSON.stringify(v)}\n`);
};
const session = randomUUID();
note({ argv: process.argv.slice(2), cwd: process.cwd(), mode: process.env.KEEL_ROUTER_MODE ?? null, electron: process.env.ELECTRON_RUN_AS_NODE ?? null, path: process.env.PATH ?? null, keelHome: process.env.KEEL_HOME ?? null, pid: process.pid });
let inited = false;
const init = (): void => {
  if (inited) return;
  inited = true;
  process.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init', session_id: session, tools: ['Bash', 'Write', 'SendMessage'] })}\n`);
};

if (stubborn) process.on('SIGTERM', () => note({ term: true }));
const said = process.env.FAKE_CLAUDE_STDERR;
if (said !== undefined) {
  // The write ends before the exit: a pipe is written asynchronously on macOS.
  process.stderr.write(`${said}\n`, () => {
    if (process.env.FAKE_CLAUDE_MODE === 'die') process.exit(1);
  });
}
const parent = process.ppid;
setInterval(() => {
  if (process.ppid !== parent) process.exit(0);
}, 200);

/** A minimal item/v2 (a notice) with an answer action. */
export function draftItem(code: string): Record<string, unknown> {
  return {
    schema: 'item/v2', code, type: 'notice', name: `Probe ${code}`, description: [], status: 'waiting', badges: [], links: [],
    actions: [{ id: 'answer', label: 'Answer', level: 'predefined', kind: 'answer', prompt: 'Go on?', choices: ['yes', 'no'], typed: true }],
    'needs-user': true,
  };
}

/** The script mode's file (E-APPLIVE.W4): the world writes it with real values. */
export interface FakeScript {
  /** The app's start signal's text (args.ts START_TEXT), given here so the fake imports nothing of the app and boots fast. */
  startText: string;
  /** router-app.sh's PATH and HOME (jq and git on it). */
  path: string;
  home: string;
  /** sync end waits for this file: the test releases the catch-up once it has seen its banner (a timed hold raced the app's file watcher). */
  release: string;
  start: Array<Record<string, unknown>>;
  on: Array<{ line: string; put?: Array<Record<string, unknown>>; del?: string[] }>;
}

const scriptFile = process.env.FAKE_CLAUDE_SCRIPT;
const script: FakeScript | null = scriptFile === undefined ? null : (JSON.parse(readFileSync(scriptFile, 'utf8')) as FakeScript);
const routerApp = (...args: string[]): void => {
  if (script === null) return;
  try {
    execFileSync(path.join('scripts', 'router-app.sh'), args, { stdio: 'ignore', env: { PATH: script.path, HOME: script.home, LANG: 'C' } });
    note({ script: args });
  } catch (e) {
    note({ scriptFailed: args, why: (e as Error).message });
  }
};
const putItem = (item: Record<string, unknown>): void => {
  mkdirSync(path.join('.router', 'app', 'items'), { recursive: true });
  writeFileSync(path.join('.router', 'app', 'items', `${item.code as string}.json`), JSON.stringify(item));
  routerApp('item', 'put', item.code as string);
};
/** The catch-up, run on the app's start signal only. */
const catchUp = (): void => {
  if (script === null) return;
  const argv = process.argv.slice(2);
  const at = argv.indexOf('-n');
  const name = at >= 0 ? (argv[at + 1] ?? 'router-unnamed') : 'router-unnamed';
  routerApp('start', name);
  for (const item of script.start) putItem(item);
  const release = script.release;
  const poll = setInterval(() => {
    if (!existsSync(release)) return;
    clearInterval(poll);
    routerApp('sync', 'end');
  }, 50);
};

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
  if (mute && content.includes('SPEAK')) mute = false;
  if (mute) return;
  init();
  if (script !== null && content === script.startText) catchUp();
  for (const step of script?.on ?? []) {
    if (step.line !== content) continue;
    // Dels first: Ready goes before any item that waits on the owner is put (W4 review I2).
    for (const id of step.del ?? []) routerApp('item', 'del', id);
    for (const item of step.put ?? []) putItem(item);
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
  const reply = /^Owner \(app\): message (m[0-9]{1,9}): .*REPLY/.exec(content);
  if (reply !== null) {
    const id = `reply-${reply[1] as string}`;
    const item = { schema: 'item/v2', code: id, type: 'notice', name: `Reply to ${reply[1] as string}`, description: ['Noted: it is on the list.'], status: 'done', badges: [], links: [], actions: [], 'needs-user': false };
    mkdirSync(path.join('.router', 'app', 'items'), { recursive: true });
    writeFileSync(path.join('.router', 'app', 'items', `${id}.json`), JSON.stringify(item));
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
