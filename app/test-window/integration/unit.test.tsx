// Screen 3, one work unit (E-APPSIGN.W2), at the bridge: opened from a result on Waits on you, drawn
// in jsdom inside the real App against the stub bridge. What the owner can do comes first; the gate's
// checks are badges in words; the review rounds are folded; each action sends exactly its request and
// slot; a worker's markup is text; Back returns to the list; an item no longer listed says why.
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import type { Item, View } from '../../src/shared/contract.ts';
import { App } from '../../src/window/App.tsx';
import { BridgeProvider } from '../../src/window/bridge.ts';
import { VIEWS, fakeUnit } from '../../src/window/fake/fixtures.ts';
import { makeStub, ok } from '../support/stub-bridge.ts';

afterEach(cleanup);

function draw(found = true, why = 'its tip moved since the list was drawn: the list shows it as it is now') {
  const view: View = structuredClone(VIEWS['every-kind']);
  const result = view.items.find((i) => i.kind === 'result') as Item;
  const stub = makeStub({
    'waiting.get': () => ok(structuredClone(view)),
    'unit.get': () => ok(found ? { found: true, unit: fakeUnit(result) } : { found: false, why }),
    'item.open': () => ok({ done: true }),
    'item.changed': () => ok({ done: true }),
    'unit.changes': () => ok({ done: true }),
  });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  return { stub, result };
}

test('Read the work unit opens screen 3: actions first, then the gate as badges in words, the rounds folded; each action sends its request', async () => {
  const user = userEvent.setup();
  const { stub, result } = draw();
  const read = await screen.findAllByRole('button', { name: 'Read the work unit' });
  await user.click(read[0] as HTMLElement);
  expect(await screen.findByRole('heading', { level: 1, name: 'Work unit' })).toBeInTheDocument();
  expect(stub.asks.filter((a) => a.name === 'unit.get').at(-1)?.args).toEqual({ item: result.id });
  const heads = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
  expect(heads[0]).toBe('What you can do now');
  expect(heads).toEqual(['What you can do now', "Keel's gate", 'Tests and review', 'The work', 'History (2)', 'Docs (1)', 'Review rounds (2)']);
  const badges = within(screen.getByRole('list', { name: "The gate's checks" })).getAllByRole('listitem').map((li) => li.textContent);
  expect(badges).toEqual(['1·notes passes', '3·review waived', '8·manual-review fails']);
  expect(screen.getByText('keel mr confirm wu <tip> --as <you>')).toBeInTheDocument();
  expect(screen.getByText('feat(E-X.W1): the reader <script>alert(1)</script>', { exact: false })).toBeInTheDocument();
  expect(document.querySelector('script')).toBeNull();
  const rounds = document.querySelectorAll('details');
  expect(rounds).toHaveLength(2);
  for (const d of rounds) expect(d.open).toBe(false);
  for (const [name, request] of [['Open the result', 'item.open'], ['What changed', 'item.changed'], ['Code changes', 'unit.changes']] as const) {
    await user.click(screen.getByRole('button', { name }));
    expect(stub.asks.at(-1)).toEqual({ name: request, args: { item: result.id } });
  }
  await user.click(screen.getByRole('button', { name: 'Back to the list' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Waits on you' })).toBeInTheDocument();
});

test('an item that moved says why on screen 3, and Back returns', async () => {
  const user = userEvent.setup();
  draw(false);
  await user.click((await screen.findAllByRole('button', { name: 'Read the work unit' }))[0] as HTMLElement);
  expect(await screen.findByRole('alert')).toHaveTextContent('This work unit cannot be shown: its tip moved since the list was drawn');
  await user.click(screen.getByRole('button', { name: 'Back to the list' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Waits on you' })).toBeInTheDocument();
});

test('review round 1: every hidden character in a worker\'s text shows as its mark on screen 3 and on the list, never as itself', async () => {
  const one = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Zl}\p{Zp}]/u;
  const all: string[] = [];
  for (let c = 0; c <= 0x10ffff; c++) if ((c < 0xd800 || c > 0xdfff) && one.test(String.fromCodePoint(c))) all.push(String.fromCodePoint(c));
  const hostile = `x${all.join('')}y`;
  const view: View = structuredClone(VIEWS['every-kind']);
  const result = view.items.find((i) => i.kind === 'result') as Item;
  result.why = hostile;
  const unit = fakeUnit(result);
  unit.history = [{ hash: 'a1b2c3d', at: '2026-11-29T10:00:00Z', subject: hostile }];
  unit.docs = [{ status: 'A', path: `docs/${hostile}` }];
  const stub = makeStub({ 'waiting.get': () => ok(structuredClone(view)), 'unit.get': () => ok({ found: true, unit }) });
  render(
    <BridgeProvider bridge={stub.bridge}>
      <App />
    </BridgeProvider>,
  );
  const user = userEvent.setup();
  await screen.findAllByRole('button', { name: 'Read the work unit' });
  expect(one.test(document.body.textContent ?? '')).toBe(false);
  expect(document.body.textContent).toContain('\\u{202e}');
  await user.click((await screen.findAllByRole('button', { name: 'Read the work unit' }))[0] as HTMLElement);
  await screen.findByRole('heading', { level: 1, name: 'Work unit' });
  expect(one.test(document.body.textContent ?? '')).toBe(false);
  for (const mark of ['\\u{61c}', '\\u{ad}', '\\u{3164}', '\\u{fe0f}', '\\u{e007f}', '\\u{2066}']) expect(document.body.textContent).toContain(mark);
});

test('W3 carry-over: a why that may carry git or keel words shows a hidden character as its mark, never as itself', async () => {
  const user = userEvent.setup();
  draw(false, 'git said refs/heads/wu/E-X/w1\u202Etxt.exe');
  const read = await screen.findAllByRole('button', { name: 'Read the work unit' });
  await user.click(read[0] as HTMLElement);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).not.toContain('\u202E');
  expect(alert.textContent).toContain('\\u{202e}');
});
