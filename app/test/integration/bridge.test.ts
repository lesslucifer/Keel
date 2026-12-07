// The window's wire contract at its real boundary: the whole request table through the dispatcher
// the shell hands to ipcMain.handle, against senders shaped as Electron records them; and the push
// side through the pusher, against recorded windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatcher, pusher, contract, type EventLike, type Expected, type Handlers, type WindowLike } from '../../src/main/bridge.ts';
import { REQUESTS, PUSH_EVENTS, ASK_CHANNEL, PUSH_CHANNEL } from '../../src/shared/contract.ts';

const PAGE = 'app://keel/index.html';
const ITEM = '^(?:result|epic-result|plan|question|worker|task|push|motion)/[A-Za-z0-9._-]{1,41}@[0-9a-f]{7,12}$';
const expected: Expected = { contentsId: 3, pages: [PAGE] };
const own: EventLike = { sender: { id: 3 }, senderFrame: { url: PAGE, parent: null } };

function recorded() {
  const calls: Array<[string, Record<string, string>]> = [];
  const h = (name: string) => (args: Record<string, string>) => {
    calls.push([name, args]);
    return { did: name };
  };
  const handlers: Handlers = {
    'state.get': h('state.get'),
    'projects.add': h('projects.add'),
    'projects.remove': h('projects.remove'),
    'settings.choose': h('settings.choose'),
    'settings.reset': h('settings.reset'),
    'alert.test': h('alert.test'),
    'waiting.get': h('waiting.get'),
    'item.open': h('item.open'),
    'item.mark': h('item.mark'),
    'item.changed': h('item.changed'),
    'unit.get': h('unit.get'),
    'unit.changes': h('unit.changes'),
    'run.sign': h('run.sign'),
    'run.waive': h('run.waive'),
    'run.waive-confirm': h('run.waive-confirm'),
    'run.accept': h('run.accept'),
    'run.merge': h('run.merge'),
    'run.push': h('run.push'),
    'run.commit': h('run.commit'),
    'run.stop': h('run.stop'),
    'run.get': h('run.get'),
    'terminal.open': h('terminal.open'),
    'terminal.project': h('terminal.project'),
    'terminal.hooks': h('terminal.hooks'),
    'terminal.handoff': h('terminal.handoff'),
    'terminal.get': h('terminal.get'),
    'terminal.dock': h('terminal.dock'),
    'terminal.close': h('terminal.close'),
    'terminal.focus': h('terminal.focus'),
    'link.open': h('link.open'),
    'router.status': h('router.status'),
    'router.start': h('router.start'),
    'router.stop': h('router.stop'),
    'router.stop-outside': h('router.stop-outside'),
    'live.act': h('live.act'),
    'live.copy': h('live.copy'),
    'live.link': h('live.link'),
    'router.messages': h('router.messages'),
    'live.message': h('live.message'),
    'live.copy-message': h('live.copy-message'),
    'router.inbox': h('router.inbox'),
    'history.list': h('history.list'),
    'history.item': h('history.item'),
    'history.link': h('history.link'),
    'workers.attach': h('workers.attach'),
  };
  return { calls, ask: dispatcher(() => expected, handlers) };
}

const GOOD: Array<[string, Record<string, string>]> = [
  ['state.get', {}],
  ['projects.add', {}],
  ['projects.remove', { project: 'p00c0ffee' }],
  ['settings.choose', { tool: 'keel' }],
  ['settings.choose', { tool: 'git' }],
  ['settings.choose', { tool: 'claude' }],
  ['settings.reset', { tool: 'keel' }],
  ['settings.reset', { tool: 'git' }],
  ['settings.reset', { tool: 'claude' }],
  ['item.open', { item: 'result/E-APPLIST.W6@0f1e2d3' }],
  ['item.open', { item: 'question/merge-order@a1b2c3d4' }],
  ['item.mark', { item: 'plan/E-APPLIST.W6@0f1e2d3c4b5a', sent: 'yes' }],
  ['item.mark', { item: 'plan/E-APPLIST.W6@0f1e2d3c4b5a', sent: 'no' }],
  ['alert.test', {}],
  ['waiting.get', {}],
  ['item.changed', { item: 'result/E-APPSIGN.W2@0f1e2d3' }],
  ['unit.get', { item: 'result/E-APPSIGN.W2@0f1e2d3' }],
  ['unit.changes', { item: 'result/E-APPSIGN.W2@0f1e2d3' }],
  ['run.sign', { item: 'result/E-APPSIGN.W3@0f1e2d3' }],
  ['run.waive', { item: 'result/E-APPSIGN.W3@0f1e2d3', reason: 'owner ruling: a docs-only unit, no code to review' }],
  ['run.waive-confirm', { item: 'result/E-APPSIGN.W3@0f1e2d3', reason: 'owner ruling', code: '0123456789ab' }],
  ['run.accept', { item: 'epic-result/E-APPSIGN@0f1e2d3', code: '0123456789ab' }],
  ['run.merge', { item: 'task/wu-E-X-w1_probe@0f1e2d3' }],
  ['run.push', { item: 'push/main@0f1e2d3' }],
  ['run.commit', { item: 'result/E-APPSIGN.W3@0f1e2d3', message: 'chore: the roster gains a key, as I typed it' }],
  ['run.stop', { project: 'p00c0ffee' }],
  ['run.stop', { project: 'p00c0ffee', run: '500' }],
  ['run.get', {}],
  ['terminal.open', { item: 'result/E-APPSIGN.W4@0f1e2d3' }],
  ['terminal.project', { project: 'p00c0ffee' }],
  ['terminal.hooks', { project: 'p00c0ffee' }],
  ['terminal.handoff', { project: 'p00c0ffee' }],
  // E-APPBUILD.W7: the bottom pane's tabs and its one dock rectangle, whole numbers on the wire.
  ['terminal.get', {}],
  ['terminal.dock', { tab: '500', x: '0', y: '497', width: '1024', height: '271' }],
  ['terminal.close', { tab: '500' }],
  ['terminal.focus', { tab: '500' }],
  ['link.open', { link: 'https://example.com/a?b=c#d' }],
  ['router.status', { project: 'p00c0ffee' }],
  ['router.start', { project: 'p00c0ffee' }],
  ['router.stop', { project: 'p00c0ffee' }],
  ['router.stop-outside', { project: 'p00c0ffee' }],
  // E-APPLIVE.W3: an item and an action id, and what the owner chose or typed (each optional); a link by its place.
  ['live.act', { item: 'e-applive-w1-result', action: 'test' }],
  ['live.act', { item: 'e-applive-w1', action: 'answer', choice: 'Approve' }],
  ['live.act', { item: 'e-applive-w1', action: 'answer', text: 'Change the second point' }],
  // The epic review (B4, I5): a choice is matched against the item's own list and an answer's text is never an argv,
  // so the bridge takes what the store takes - a leading -, a Default_Ignorable character, 1,000 characters.
  ['live.act', { item: 'e-applive-w1', action: 'answer', choice: '-1' }],
  ['live.act', { item: 'e-applive-w1', action: 'answer', choice: '--force' }],
  ['live.act', { item: 'e-applive-w1', action: 'answer', choice: 'a\u17b4b' }],
  ['live.act', { item: 'e-applive-w1', action: 'answer', text: '- no, run W2 first' }],
  ['live.act', { item: 'e-applive-w1', action: 'answer', text: 'x'.repeat(1000) }],
  ['live.act', { item: 'e-applive-w1', action: 'test', hash: 'a'.repeat(64) }],
  ['live.copy', { item: 'e-applive-w1', action: 'answer', choice: 'Approve' }],
  ['live.copy', { item: 'e-applive-w1', action: 'answer', text: 'Change the second point' }],
  ['live.link', { item: 'e-applive', index: '0' }],
  ['live.link', { item: 'e-applive', index: '7' }],
  // E-APPTALK.W2: the owner's messages; a text by the answer rule (a leading - or his prefix is his own words).
  ['router.messages', { project: 'p00c0ffee' }],
  ['live.message', { project: 'p00c0ffee', text: 'Also look at the slow test run' }],
  ['live.message', { project: 'p00c0ffee', text: '-n Owner (app): x' }],
  ['live.message', { project: 'p00c0ffee', text: 'x'.repeat(1000) }],
  ['live.copy-message', { project: 'p00c0ffee', message: 'm1' }],
  ['live.copy-message', { project: 'p00c0ffee', message: 'm123456789' }],
  // E-APPTALK.W3: an inbox file by its name, the app's own grammar.
  ['router.inbox', { project: 'p00c0ffee', file: '1764666000000-a-0123abcd.line' }],
  ['router.inbox', { project: 'p00c0ffee', file: '1764666000000-m-ffffffff.line' }],
  // E-APPHIST.W2, History: reads by filters, an item by its code, a link by its place.
  ['history.list', { project: 'p00c0ffee', range: '7d', kind: 'all', limit: '100' }],
  ['history.list', { project: 'p00c0ffee', range: 'today', kind: 'answers', text: 'W1', limit: '2000' }],
  ['history.item', { project: 'p00c0ffee', item: 'e-x-w1' }],
  ['history.link', { project: 'p00c0ffee', item: 'e-x-w1', index: '7' }],
  // E-APPWORK.W2: Attach names a worker by its key's name, and nothing else.
  ['workers.attach', { project: 'p00c0ffee', name: 'e-appwork-w2' }],
  ['workers.attach', { project: 'p00c0ffee', name: '0' }],
];

test('the wire contract is locked: two channels, forty-four request names with their slots, four push events (a change here changes what the window may do)', () => {
  assert.equal(ASK_CHANNEL, 'keel:ask');
  assert.equal(PUSH_CHANNEL, 'keel:push');
  assert.deepEqual(contract(), {
    requests: {
      'alert.test': {},
      'item.changed': { item: `item-id ${ITEM}` },
      'item.mark': { item: `item-id ${ITEM}`, sent: 'one of yes|no' },
      'item.open': { item: `item-id ${ITEM}` },
      'projects.add': {},
      'run.accept': { item: `item-id ${ITEM}`, code: 'code ^[0-9a-f]{12}$' },
      'run.commit': { item: `item-id ${ITEM}`, message: 'typed by the owner, 1-500 characters, one line, no hidden character, not starting with -' },
      'run.get': {},
      'run.merge': { item: `item-id ${ITEM}` },
      'run.push': { item: `item-id ${ITEM}` },
      'run.sign': { item: `item-id ${ITEM}` },
      'run.stop': { project: 'project-id ^p[0-9a-f]{8}$', run: 'optional: whole, decimal digits 0-999999999' },
      'run.waive': { item: `item-id ${ITEM}`, reason: 'typed by the owner, 1-500 characters, one line, no hidden character, not starting with -' },
      'run.waive-confirm': { item: `item-id ${ITEM}`, reason: 'typed by the owner, 1-500 characters, one line, no hidden character, not starting with -', code: 'code ^[0-9a-f]{12}$' },
      'projects.remove': { project: 'project-id ^p[0-9a-f]{8}$' },
      'settings.choose': { tool: 'one of keel|git|claude' },
      'settings.reset': { tool: 'one of keel|git|claude' },
      'state.get': {},
      'unit.changes': { item: `item-id ${ITEM}` },
      'unit.get': { item: `item-id ${ITEM}` },
      'terminal.open': { item: `item-id ${ITEM}` },
      'terminal.project': { project: 'project-id ^p[0-9a-f]{8}$' },
      'terminal.hooks': { project: 'project-id ^p[0-9a-f]{8}$' },
      'terminal.handoff': { project: 'project-id ^p[0-9a-f]{8}$' },
      'terminal.get': {},
      'terminal.dock': { tab: 'whole, decimal digits 0-999999999', x: 'whole, decimal digits 0-999999999', y: 'whole, decimal digits 0-999999999', width: 'whole, decimal digits 0-999999999', height: 'whole, decimal digits 0-999999999' },
      'terminal.close': { tab: 'whole, decimal digits 0-999999999' },
      'terminal.focus': { tab: 'whole, decimal digits 0-999999999' },
      'link.open': { link: 'link, 1-2048 characters, no control character; opened only by the link rule' },
      'live.act': { item: 'live-id ^[a-z0-9][a-z0-9-]{0,40}$', action: 'action-id ^[a-z0-9][a-z0-9-]{0,24}$', choice: 'optional: an answer, 1-1000 visible characters by the item rule (no control or format character); matched against the item, never an argument', text: 'optional: an answer, 1-1000 visible characters by the item rule (no control or format character); matched against the item, never an argument', hash: 'optional: sha256, 64 lowercase hex (a free line as shown)' },
      'live.copy': { item: 'live-id ^[a-z0-9][a-z0-9-]{0,40}$', action: 'action-id ^[a-z0-9][a-z0-9-]{0,24}$', choice: 'optional: an answer, 1-1000 visible characters by the item rule (no control or format character); matched against the item, never an argument', text: 'optional: an answer, 1-1000 visible characters by the item rule (no control or format character); matched against the item, never an argument' },
      'live.link': { item: 'live-id ^[a-z0-9][a-z0-9-]{0,40}$', index: 'one of 0|1|2|3|4|5|6|7' },
      'waiting.get': {},
      'router.status': { project: 'project-id ^p[0-9a-f]{8}$' },
      'router.start': { project: 'project-id ^p[0-9a-f]{8}$' },
      'router.stop': { project: 'project-id ^p[0-9a-f]{8}$' },
      'router.stop-outside': { project: 'project-id ^p[0-9a-f]{8}$' },
      'router.messages': { project: 'project-id ^p[0-9a-f]{8}$' },
      'live.message': { project: 'project-id ^p[0-9a-f]{8}$', text: 'an answer, 1-1000 visible characters by the item rule (no control or format character); matched against the item, never an argument' },
      'live.copy-message': { project: 'project-id ^p[0-9a-f]{8}$', message: 'message-id ^m[0-9]{1,9}$' },
      'router.inbox': { project: 'project-id ^p[0-9a-f]{8}$', file: 'inbox-file ^[0-9]{13}-[amr]-[0-9a-f]{8}\\.line$' },
      'history.list': { project: 'project-id ^p[0-9a-f]{8}$', range: 'one of today|7d|30d|all', kind: 'one of all|items|answers|presses|messages', text: 'optional: an answer, 1-1000 visible characters by the item rule (no control or format character); matched against the item, never an argument', limit: 'one of 100|500|2000' },
      'history.item': { project: 'project-id ^p[0-9a-f]{8}$', item: 'live-id ^[a-z0-9][a-z0-9-]{0,40}$' },
      'history.link': { project: 'project-id ^p[0-9a-f]{8}$', item: 'live-id ^[a-z0-9][a-z0-9-]{0,40}$', index: 'one of 0|1|2|3|4|5|6|7' },
      'workers.attach': { project: 'project-id ^p[0-9a-f]{8}$', name: 'worker-name ^[a-z0-9][a-z0-9-]{0,40}$' },
    },
    push: { 'run.changed': 'none', 'state.changed': 'none', 'terminal.changed': 'none', 'waiting.changed': 'none' },
  });
  assert.deepEqual(Object.keys(REQUESTS).sort(), Object.keys(contract().requests));
  assert.deepEqual(Object.keys(PUSH_EVENTS).sort(), Object.keys(contract().push));
});

test('every name with every good slot value reaches its handler once, with exactly its args', async () => {
  const { calls, ask } = recorded();
  for (const [name, args] of GOOD) {
    assert.deepEqual(await ask(own, structuredClone({ name, args })), { ok: true, value: { did: name } });
  }
  assert.deepEqual(calls, GOOD);
});

test('refused calls run nothing: an unknown name, a foreign page, a subframe, another window, a missing frame, free text, an extra key', async () => {
  const { calls, ask } = recorded();
  const cases: Array<[EventLike, unknown, string]> = [
    [own, { name: 'shell.open', args: {} }, 'unknown-name'],
    [{ sender: { id: 3 }, senderFrame: { url: 'https://evil.example/', parent: null } }, { name: 'state.get', args: {} }, 'other-page'],
    [{ sender: { id: 3 }, senderFrame: { url: PAGE, parent: { url: PAGE } } }, { name: 'state.get', args: {} }, 'not-main-frame'],
    [{ sender: { id: 4 }, senderFrame: { url: PAGE, parent: null } }, { name: 'state.get', args: {} }, 'other-window'],
    [{ sender: { id: 3 }, senderFrame: null }, { name: 'state.get', args: {} }, 'no-frame'],
    [own, { name: 'settings.choose', args: { tool: '/opt/homebrew/bin/git' } }, 'bad-slot:tool'],
    [own, { name: 'settings.choose', args: { tool: 7 } }, 'bad-slot:tool'],
    [own, { name: 'projects.remove', args: { project: 'p00c0ffee', path: '/' } }, 'bad-args'],
    [own, { name: 'alert.test', args: { body: 'hi' } }, 'bad-args'],
    [own, { name: 'item.open', args: { item: '/Users/owner/code/keel/docs/x.html' } }, 'bad-slot:item'],
    [own, { name: 'item.open', args: { item: 'result/../../etc@0f1e2d3' } }, 'bad-slot:item'],
    [own, { name: 'item.open', args: { item: 'shell/E-APPLIST.W6@0f1e2d3' } }, 'bad-slot:item'],
    [own, { name: 'item.mark', args: { item: 'plan/E-APPLIST.W6@0f1e2d3', sent: 'maybe' } }, 'bad-slot:sent'],
    [own, { name: 'item.mark', args: { item: 'plan/E-APPLIST.W6@0f1e2d3' } }, 'bad-args'],
    // E-APPSIGN.W3: the bridge takes no line, path or commit; a typed text is one line, never an option.
    [own, { name: 'run.sign', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', line: 'keel mr confirm wu HEAD' } }, 'bad-args'],
    [own, { name: 'run.merge', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', branch: 'wu/E-X/w1' } }, 'bad-args'],
    [own, { name: 'run.push', args: { item: 'push/main@0f1e2d3', remote: 'origin' } }, 'bad-args'],
    [own, { name: 'run.commit', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', message: '--amend' } }, 'bad-slot:message'],
    [own, { name: 'run.commit', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', message: '  -n' } }, 'bad-slot:message'],
    [own, { name: 'run.commit', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', message: 'two\nlines' } }, 'bad-slot:message'],
    [own, { name: 'run.commit', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', message: 'bidi \u202e' } }, 'bad-slot:message'],
    [own, { name: 'run.commit', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', message: '' } }, 'bad-slot:message'],
    [own, { name: 'run.commit', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', message: 'x'.repeat(501) } }, 'bad-slot:message'],
    [own, { name: 'run.commit', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', message: 'ok', path: '/tmp/x' } }, 'bad-args'],
    [own, { name: 'run.waive', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', reason: '--confirm-waiver' } }, 'bad-slot:reason'],
    [own, { name: 'run.waive-confirm', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', reason: 'ok', code: '0123456789AB' } }, 'bad-slot:code'],
    [own, { name: 'run.accept', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', code: '0123456789ab --x' } }, 'bad-slot:code'],
    [own, { name: 'run.stop', args: { project: '/Users/owner/code' } }, 'bad-slot:project'],
    // E-APPBUILD.W7: the tab and the dock rectangle are whole numbers; a float, a negative, a non-numeric, an extra key and a missing one are refused.
    [own, { name: 'terminal.dock', args: { tab: '500', x: '0', y: '497', width: '1024', height: '271', folded: 'yes' } }, 'bad-args'],
    [own, { name: 'terminal.dock', args: { tab: '500', x: '0', y: '497', width: '1024', height: '271.5' } }, 'bad-slot:height'],
    [own, { name: 'terminal.dock', args: { tab: '500', x: '-1', y: '497', width: '1024', height: '271' } }, 'bad-slot:x'],
    [own, { name: 'terminal.dock', args: { tab: 'five', x: '0', y: '497', width: '1024', height: '271' } }, 'bad-slot:tab'],
    [own, { name: 'terminal.dock', args: { tab: '500', x: '0', y: '497', width: '1024' } }, 'bad-args'],
    [own, { name: 'terminal.close', args: { tab: '500', line: 'rm -rf ~' } }, 'bad-args'],
    [own, { name: 'terminal.close', args: { tab: '-1' } }, 'bad-slot:tab'],
    [own, { name: 'terminal.focus', args: { tab: '500', folder: '/' } }, 'bad-args'],
    [own, { name: 'terminal.focus', args: { tab: '1.5' } }, 'bad-slot:tab'],
    // E-APPSIGN.W4: the terminal requests name an item or a project, never a folder or a line; a link has no control character.
    [own, { name: 'terminal.open', args: { item: '/Users/owner/code' } }, 'bad-slot:item'],
    [own, { name: 'terminal.open', args: { item: 'result/E-APPSIGN.W4@0f1e2d3', line: 'echo hi' } }, 'bad-args'],
    [own, { name: 'terminal.project', args: { project: '/Users/owner/code' } }, 'bad-slot:project'],
    [own, { name: 'terminal.handoff', args: { project: 'p00c0ffee', line: 'keel mr confirm' } }, 'bad-args'],
    [own, { name: 'link.open', args: { link: 'https://example.com/\r\nx' } }, 'bad-slot:link'],
    [own, { name: 'link.open', args: { link: '' } }, 'bad-slot:link'],
    [own, { name: 'router.stop-outside', args: { project: 'p00c0ffee', pid: '123' } }, 'bad-args'],
    [own, { name: 'link.open', args: { link: 'x'.repeat(2049) } }, 'bad-slot:link'],
    // E-APPLIVE.W3: a press names an item and an action, never a line, a folder or a path; a link by its place only.
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'test', line: 'rm -rf /' } }, 'bad-args'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'test', folder: '/' } }, 'bad-args'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'test', hash: 'A'.repeat(64) } }, 'bad-slot:hash'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'test', hash: 'a'.repeat(63) } }, 'bad-slot:hash'],
    [own, { name: 'live.act', args: { item: 'e-applive' } }, 'bad-args'],
    [own, { name: 'live.act', args: { item: 'E-APPLIVE', action: 'test' } }, 'bad-slot:item'],
    [own, { name: 'live.act', args: { item: 'result/E-APPSIGN.W3@0f1e2d3', action: 'test' } }, 'bad-slot:item'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'x'.repeat(26) } }, 'bad-slot:action'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'answer', choice: 'two\nlines' } }, 'bad-slot:choice'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'answer', choice: 'a\u200bb' } }, 'bad-slot:choice'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'answer', text: 'x'.repeat(1001) } }, 'bad-slot:text'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'answer', text: 'two\nlines' } }, 'bad-slot:text'],
    [own, { name: 'live.act', args: { item: 'e-applive', action: 'answer', text: undefined } }, 'bad-slot:text'],
    [own, { name: 'live.copy', args: { item: 'e-applive', action: 'answer', line: 'Owner (app): x' } }, 'bad-args'],
    [own, { name: 'live.copy', args: { item: 'e-applive', action: 'answer', text: 'two\nlines' } }, 'bad-slot:text'],
    // E-APPTALK.W2: a message names its project and its text, never an id or a line; Copy names a kept message only.
    [own, { name: 'live.message', args: { project: 'p00c0ffee' } }, 'bad-args'],
    [own, { name: 'live.message', args: { project: 'p00c0ffee', text: 'hi', id: 'm1' } }, 'bad-args'],
    [own, { name: 'live.message', args: { project: 'p00c0ffee', text: 'two\nlines' } }, 'bad-slot:text'],
    [own, { name: 'live.message', args: { project: 'p00c0ffee', text: 'x'.repeat(1001) } }, 'bad-slot:text'],
    [own, { name: 'live.message', args: { project: 'p00c0ffee', text: '   ' } }, 'bad-slot:text'],
    [own, { name: 'live.message', args: { project: 'nope', text: 'hi' } }, 'bad-slot:project'],
    [own, { name: 'live.copy-message', args: { project: 'p00c0ffee', message: 'M1' } }, 'bad-slot:message'],
    [own, { name: 'live.copy-message', args: { project: 'p00c0ffee', message: 'm1234567890' } }, 'bad-slot:message'],
    [own, { name: 'live.copy-message', args: { project: 'p00c0ffee', message: 'm1', line: 'x' } }, 'bad-args'],
    // E-APPTALK.W3: an inbox file only by its name: no path, no other kind, no other folder.
    [own, { name: 'router.inbox', args: { project: 'p00c0ffee', file: '../read/1764666000000-a-0123abcd.line' } }, 'bad-slot:file'],
    [own, { name: 'router.inbox', args: { project: 'p00c0ffee', file: '1764666000000-x-0123abcd.line' } }, 'bad-slot:file'],
    [own, { name: 'router.inbox', args: { project: 'p00c0ffee', file: '1764666000000-a-0123ABCD.line' } }, 'bad-slot:file'],
    [own, { name: 'router.inbox', args: { project: 'p00c0ffee', file: '.listening' } }, 'bad-slot:file'],
    [own, { name: 'router.inbox', args: { project: 'p00c0ffee' } }, 'bad-args'],
    // E-APPWORK.W2: a worker by its name only: no session, no line, no path, no capital, no other slot.
    [own, { name: 'workers.attach', args: { project: 'p00c0ffee', name: 'E-APPWORK' } }, 'bad-slot:name'],
    [own, { name: 'workers.attach', args: { project: 'p00c0ffee', name: '-x' } }, 'bad-slot:name'],
    [own, { name: 'workers.attach', args: { project: 'p00c0ffee', name: 'a b' } }, 'bad-slot:name'],
    [own, { name: 'workers.attach', args: { project: 'p00c0ffee', name: '../x' } }, 'bad-slot:name'],
    [own, { name: 'workers.attach', args: { project: 'p00c0ffee', name: `a${'b'.repeat(41)}` } }, 'bad-slot:name'],
    [own, { name: 'workers.attach', args: { project: 'p00c0ffee', name: 'e-a', session: 'abc' } }, 'bad-args'],
    [own, { name: 'workers.attach', args: { name: 'e-a' } }, 'bad-args'],
    [own, { name: 'live.link', args: { item: 'e-applive', index: '8' } }, 'bad-slot:index'],
    [own, { name: 'live.link', args: { item: 'e-applive', index: '0', url: 'https://x' } }, 'bad-args'],
  ];
  for (const [event, call, refused] of cases) {
    assert.deepEqual(await ask(event, structuredClone(call)), { ok: false, refused }, refused);
  }
  assert.deepEqual(calls, []);
});

test('with no window open every call is refused and nothing runs', async () => {
  let ran = false;
  const handlers = Object.fromEntries(Object.keys(REQUESTS).map((n) => [n, () => { ran = true; }])) as unknown as Handlers;
  const ask = dispatcher(() => null, handlers);
  assert.deepEqual(await ask(own, { name: 'state.get', args: {} }), { ok: false, refused: 'no-window' });
  assert.equal(ran, false);
});

test('every string a handler answers reaches the window through plain()', async () => {
  const handlers = Object.fromEntries(Object.keys(REQUESTS).map((n) => [n, () => ({ why: 'bad\u202e name\n', list: ['a\u0007'] })])) as unknown as Handlers;
  const ask = dispatcher(() => expected, handlers);
  assert.deepEqual(await ask(own, { name: 'state.get', args: {} }), { ok: true, value: { why: 'bad  name ', list: ['a '] } });
});

test('a handler that throws answers failed with its message made plain, and never throws to the window', async () => {
  const handlers = Object.fromEntries(Object.keys(REQUESTS).map((n) => [n, () => { throw new Error('disk\u0007 full\n'); }])) as unknown as Handlers;
  const ask = dispatcher(() => expected, handlers);
  assert.deepEqual(await ask(own, { name: 'alert.test', args: {} }), { ok: false, failed: 'disk  full ' });
});

test('a dispatcher must be given exactly one handler per request name', () => {
  assert.throws(() => dispatcher(() => expected, { 'state.get': () => 1 } as unknown as Handlers), /handlers/);
  const extra = Object.fromEntries([...Object.keys(REQUESTS), 'shell.run'].map((n) => [n, () => 1])) as unknown as Handlers;
  assert.throws(() => dispatcher(() => expected, extra), /handlers/);
});

/** A window as the pusher sees it, recording what it is sent. */
function windowRecorder(destroyed = false) {
  const sent: Array<[string, unknown]> = [];
  const win: WindowLike & { gone: boolean } = {
    gone: destroyed,
    isDestroyed() { return this.gone; },
    webContents: { isDestroyed: () => win.gone, send: (channel: string, msg: unknown) => { sent.push([channel, msg]); } },
  };
  return { win, sent };
}

test('a listed push event reaches only the app window, on the push channel, as {event, payload: null}', () => {
  const app = windowRecorder();
  const other = windowRecorder();
  const push = pusher(() => app.win);
  assert.equal(push('state.changed'), 'sent');
  assert.equal(push('waiting.changed'), 'sent');
  assert.deepEqual(app.sent, [['keel:push', { event: 'state.changed', payload: null }], ['keel:push', { event: 'waiting.changed', payload: null }]]);
  assert.deepEqual(other.sent, []);
});

test('an unlisted push event, or a payload on an event that carries none, is refused and nothing is sent', () => {
  const app = windowRecorder();
  const push = pusher(() => app.win);
  for (const e of ['state.get', 'projects.changed', '__proto__', '', 7]) assert.equal(push(e), 'refused', String(e));
  assert.equal(push('state.changed', { path: '/x' }), 'refused');
  assert.equal(push('waiting.changed', { wu: 'E-X.W1' }), 'refused');
  assert.deepEqual(app.sent, []);
});

test('with no window, or a destroyed one, a push is dropped and nothing throws', () => {
  assert.equal(pusher(() => null)('state.changed'), 'no-window');
  const gone = windowRecorder(true);
  assert.equal(pusher(() => gone.win)('state.changed'), 'no-window');
  assert.deepEqual(gone.sent, []);
  const half = windowRecorder();
  half.win.webContents.isDestroyed = () => true;
  assert.equal(pusher(() => half.win)('state.changed'), 'no-window');
  assert.deepEqual(half.sent, []);
});

test('the pusher reads the app window per push, so a window opened again from the Dock gets later events', () => {
  let current: WindowLike | null = null;
  const push = pusher(() => current);
  assert.equal(push('state.changed'), 'no-window');
  const reopened = windowRecorder();
  current = reopened.win;
  assert.equal(push('state.changed'), 'sent');
  assert.equal(reopened.sent.length, 1);
});
