// One item on screen 2 (E-APPLIST.W6): what it is, which work unit or epic, its tip and since when, why
// it waits, who acts, a line the owner may run himself as text, and its actions: Read the work unit
// (a result: screen 3, E-APPSIGN.W2), Open (a page, an epic
// result, or a question's text shown in place) and Mark sent or Not sent. Every value is React text.
// An item a click on an alert pointed at carries a badge saying so. Buttons are outline pills: a card
// of items holds no solid one (mx3a: one at most per card, and here each row is equal).
import { useState } from 'react';
import type { Item, Run, RunKind } from '../../shared/contract.ts';
import { itemRunCode } from '../../shared/run.ts';
import type { Request } from '../bridge.ts';
import { visible } from '../../shared/hidden.ts';
import { sinceText, type ActionView } from '../hooks.ts';
import { Badge } from './Badge.tsx';
import { Button } from './Button.tsx';
import { Path } from './Path.tsx';
import { Row } from './Row.tsx';
import { RunLine } from './RunLine.tsx';
import { AttachButton, WorkerLines } from './WorkerLine.tsx';
import type { WorkerRow } from '../../shared/workers.ts';

const OPEN_WORDS: Record<Item['kind'], string> = {
  result: 'Open the result',
  'epic-result': 'Open the epic result',
  plan: 'Open the plan',
  question: 'Show the question',
  worker: 'Open',
  task: 'Open',
  push: 'Open',
  motion: 'Open',
};

/** What it is about, in one line: the work unit or epic, the branch, the tip, since when. */
function meta(item: Item): string {
  const parts = [item.wu ?? item.epic, item.branch, item.tip === null ? null : `tip ${item.tip}`, item.since === null ? null : sinceText(item.since)];
  return parts.filter((p): p is string => p !== null && p !== '').join(' · ');
}

/** E-APPSIGN.W3: the item's command button, if it has one: its words and its request. The main part checks and confirms it. */
export function commandOf(item: Item): { words: string; request: Request } | null {
  const args = { item: item.id };
  switch (item.title) {
    case 'Result to sign':
      return { words: 'Sign off…', request: { name: 'run.sign', args } };
    case 'Epic result to sign':
      return { words: 'Sign off the epic…', request: { name: 'run.sign', args } };
    case 'Result to merge':
      return { words: 'Merge…', request: { name: 'run.merge', args } };
    case 'Epic result to merge':
      return { words: 'Merge into main…', request: { name: 'run.merge', args } };
  }
  if (item.kind === 'task') return { words: 'Merge task…', request: { name: 'run.merge', args } };
  if (item.kind === 'push' && item.line !== null) return { words: 'Push…', request: { name: 'run.push', args } };
  return null;
}

/** The run kind an item's command button starts, for its loading state; null when the item has no command. */
export function commandKind(item: Item): RunKind | null {
  if (item.title === 'Result to sign' || item.title === 'Epic result to sign') return 'sign';
  if (item.title === 'Result to merge' || item.title === 'Epic result to merge' || item.kind === 'task') return 'merge';
  if (item.kind === 'push' && item.line !== null) return 'push';
  return null;
}

/** The runs that belong to an item: those the main part started from it, by the one shared run code (shared/run.ts) every layer keys by. */
export function runsOfItem(item: Item, runs: readonly Run[]): Run[] {
  const code = itemRunCode(item.id);
  return runs.filter((r) => r.item === code);
}

/** The run that belongs under an item: started from it (one item is locked to one run, E-RUNFIX.W5). */
export function runOf(item: Item, runs: readonly Run[]): Run | null {
  return runsOfItem(item, runs)[0] ?? null;
}

export function ItemRow({ item, action, focused, onRead, runs = [], workers = [], project = '' }: { item: Item; action: ActionView; focused: boolean; onRead?: ((id: string) => void) | undefined; runs?: readonly Run[]; workers?: readonly WorkerRow[]; project?: string }) {
  const { busy, run } = action;
  const command = commandOf(item);
  const mine = runOf(item, runs);
  // E-RUNFIX.W5's per-item lock: while a run started from this item is going, every button here is off.
  const locked = mine !== null && mine.state === 'running';
  const off = busy || locked;
  const [shown, setShown] = useState(false);
  const actions = (
    <>
      {command === null ? null : (
        <Button disabled={off} busy={locked} onClick={() => void run(command.request)}>
          {command.words}
        </Button>
      )}
      {item.kind === 'result' && onRead !== undefined ? (
        <Button kind="plain" disabled={off} onClick={() => onRead(item.id)}>
          Read the work unit
        </Button>
      ) : null}
      {item.open === 'page' || item.open === 'archive' ? (
        <Button disabled={off} onClick={() => void run({ name: 'item.open', args: { item: item.id } })}>
          {OPEN_WORDS[item.kind]}
        </Button>
      ) : null}
      {item.open === 'text' ? (
        <Button disabled={off} onClick={() => setShown((s) => !s)}>
          {shown ? 'Hide the question' : 'Show the question'}
        </Button>
      ) : null}
      {item.branch !== null ? (
        <Button disabled={off} onClick={() => void run({ name: 'terminal.open', args: { item: item.id } })}>
          Terminal
        </Button>
      ) : null}
      {item.markable && item.group !== 'sent' ? (
        <Button disabled={off} onClick={() => void run({ name: 'item.mark', args: { item: item.id, sent: 'yes' } })}>
          Mark sent
        </Button>
      ) : null}
      {item.markable && item.group === 'sent' ? (
        <Button disabled={off} onClick={() => void run({ name: 'item.mark', args: { item: item.id, sent: 'no' } })}>
          Not sent
        </Button>
      ) : null}
    </>
  );
  const info = meta(item);
  return (
    <Row label={item.title} actions={actions}>
      {focused ? (
        <div className="flex">
          <Badge tone="set">From your alert</Badge>
        </div>
      ) : null}
      {info === '' ? null : <span className="text-ui-sm text-ink-secondary">{visible(info)}</span>}
      <span className="text-ink">{visible(item.why)}</span>
      {/* E-APPWORK.W2: the item's workers with their state and Attach; with none read, its worker's name as before. */}
      {workers.length > 0 ? <WorkerLines rows={workers} project={project} action={action} /> : item.worker === null ? null : <span className="text-ui-sm text-ink-secondary">{visible(`Its worker: ${item.worker}`)}</span>}
      {item.line === null ? null : item.kind === 'worker' && item.worker !== null && project !== '' ? (
        <div className="flex flex-wrap items-center gap-xs">
          <Path path={visible(item.line)} />
          <AttachButton name={item.worker} project={project} action={action} />
        </div>
      ) : (
        <Path path={visible(item.line)} />
      )}
      {item.open === 'text' && shown ? (
        <ul aria-label="The question" className="m-0 flex flex-col gap-half pl-xl">
          {item.text.map((line, i) => (
            <li key={`${i}:${line}`} className="text-ink">
              {visible(line)}
            </li>
          ))}
        </ul>
      ) : null}
      {mine === null ? null : <RunLine run={mine} />}
      {action.subject === item.id && action.note !== '' ? (
        <p role="status" className="m-0 font-medium text-ink">
          {visible(action.note)}
        </p>
      ) : null}
    </Row>
  );
}
