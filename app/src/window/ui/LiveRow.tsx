// One router item on the Items screen (E-APPLIVE.W3; the W3 design's places; E-APPHIST.W1, item/v2): its name and
// status pill, the pill in the status's list colour; a meta line with Waits on you (needs-user) first, then its
// badges (a former tag is a neutral badge); its description, one line each;
// its links as underlined words; its actions as outline buttons by their level, a command's line and folder
// in small grey type under them. A broken item is one problem line in its place. Every value is React text,
// never markup, and passes visible(); a press names the item and the action only (live.act, live.link).
// E-APPTALK.W2 (A26): a command's end answer (<command id>-end, "How did it go?", Done or Failed) is drawn right
// under its command, not among the item's other answers. E-APPHIST.W2: a History link opens the item's History page.
import { useState } from 'react';
import type { LiveAct, LiveAction, LiveRow as Row, LiveTone, Run } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { ANSWER_CAP, LIVE_STATUS_TONES, NO_ROUTER, pairEnds } from '../../shared/live.ts';
import { deliveryText, type AnswerArgs } from '../../shared/router.ts';
import { deliveryKey, type ActionView } from '../hooks.ts';
import { Button } from './Button.tsx';
import { RunPanel } from './RunPanel.tsx';
import { TextBox } from './TextBox.tsx';

/** A tone as the app draws it (the design's tone map): an outline for neutral, the badge fills for the rest. */
const TONE: Record<LiveTone, string> = {
  neutral: 'border border-edge text-ink-secondary',
  info: 'bg-set text-on-set',
  good: 'bg-found text-on-found',
  bad: 'bg-missing text-on-missing',
  warn: 'bg-warn text-on-warn',
};

export function Pill({ tone, children }: { tone: LiveTone; children: string }) {
  return <span className={`inline-flex h-badge shrink-0 items-center rounded-pill px-xs font-ui text-ui-sm ${TONE[tone]}`}>{children}</span>;
}

/** A predefined act that opens a confirm (today's dialog) ends its words with an ellipsis. */
const CONFIRMS = new Set(['sign-off', 'merge', 'rule-commit', 'push']);

/** The words on an action's button: its label, with … when a dialog comes first. */
export function buttonWords(a: LiveAction, act: LiveAct): string {
  const dialog = (a.level === 'predefined' && CONFIRMS.has(a.kind)) || act.level === 'needs-review';
  return dialog ? `${visible(a.label)}…` : visible(a.label);
}

/** The run that belongs under the item: one on a branch a predefined action names. */
function runFor(actions: readonly LiveAction[], runs: readonly Run[]): Run | null {
  const branches = new Set(actions.flatMap((a) => (a.level === 'predefined' && 'branch' in a ? [a.branch] : [])));
  return runs.find((r) => r.branch !== null && branches.has(r.branch)) ?? null;
}

export function LiveRow({ row, action, catchingUp, onUnit, runs = [], project = '', onHistory }: { row: Row; action: ActionView; catchingUp: boolean; onUnit?: ((id: string) => void) | undefined; runs?: readonly Run[]; project?: string; onHistory?: ((code: string) => void) | undefined }) {
  const { busy, run } = action;
  const [typed, setTyped] = useState<Record<string, string>>({});
  if (row.item === null) {
    return (
      <p role="alert" className="m-0 py-row font-medium text-problem">
        {visible(`An item could not be read: ${row.id}: ${row.problem ?? 'it is not an item'}`)}
      </p>
    );
  }
  const item = row.item;
  const act = (a: LiveAction): LiveAct => row.acts.find((x) => x.id === a.id) ?? { id: a.id, level: a.level, raised: null };
  const press = (a: LiveAction, extra: { choice?: string; text?: string } = {}) => void run({ name: 'live.act', args: { item: item.code, action: a.id, ...extra } });
  // E-APPTALK.W1, A23: an answer's outcome is its delivery mark under the item: sending, sent at a time, or not sent.
  const answer = (a: LiveAction, extra: { choice: string } | { text: string }) => {
    const args: AnswerArgs = { item: item.code, action: a.id, ...extra };
    void run({ name: 'live.act', args }, { answer: { project, args, words: 'choice' in extra ? extra.choice : extra.text } });
  };
  const mark = action.marks.get(deliveryKey(project, item.code));
  const going = runs.some((r) => r.state === 'running');
  const mine = runFor(item.actions, runs);
  const commands = item.actions.filter((a): a is Extract<LiveAction, { line: string }> => a.level !== 'predefined');
  const { ends, paired } = pairEnds(item.actions);

  const answerBox = (a: Extract<LiveAction, { kind: 'answer' }>) => {
    const text = typed[a.id] ?? '';
    return (
      <div key={a.id} className="flex w-full flex-col gap-xs">
        <span className="text-ink">{visible(a.prompt)}</span>
        <div className="flex flex-wrap items-end gap-xs">
          {a.choices.map((c) => (
            <Button key={c} disabled={busy} onClick={() => answer(a, { choice: c })}>
              {visible(c)}
            </Button>
          ))}
          {a.typed ? (
            <>
              <div className="flex-1">
                <TextBox label="Or type your answer" value={text} disabled={busy} maxLength={ANSWER_CAP} onChange={(v) => setTyped((t) => ({ ...t, [a.id]: v }))} />
              </div>
              <Button disabled={busy || text.trim() === ''} onClick={() => answer(a, { text })}>
                Send
              </Button>
            </>
          ) : null}
        </div>
      </div>
    );
  };

  const buttons = item.actions.flatMap((a) => {
    // A command's end answer is drawn under its command (A26).
    if (paired.has(a.id)) return [];
    const look = act(a);
    if (a.level === 'predefined' && a.kind === 'answer') return [answerBox(a)];
    if (a.level === 'predefined' && a.kind === 'rule-commit') {
      const text = typed[a.id] ?? '';
      return (
        <div key={a.id} className="flex w-full flex-wrap items-end gap-xs">
          <div className="flex-1">
            <TextBox label="Commit message" value={text} disabled={busy} onChange={(v) => setTyped((t) => ({ ...t, [a.id]: v }))} />
          </div>
          <Button disabled={busy || going || text.trim() === ''} onClick={() => press(a, { text })}>
            {buttonWords(a, look)}
          </Button>
        </div>
      );
    }
    // A sign-off whose review is not a PASS: its unit's screen, where the waiver steps are.
    if (look.unit !== undefined && onUnit !== undefined) {
      const unit = look.unit;
      return (
        <Button key={a.id} disabled={false} onClick={() => onUnit(unit)}>
          {buttonWords(a, look)}
        </Button>
      );
    }
    const waits = a.level !== 'predefined' && catchingUp;
    const runsOne = a.level === 'predefined' && CONFIRMS.has(a.kind);
    return (
      <Button key={a.id} disabled={busy || waits || (runsOne && going)} onClick={() => press(a)}>
        {buttonWords(a, look)}
      </Button>
    );
  });

  return (
    <div role="group" aria-labelledby={`live-${item.code}`} className="flex flex-col gap-half py-row">
      <div className="flex flex-wrap items-center gap-xs">
        <span id={`live-${item.code}`} className="text-body-lg font-ui text-ink">
          {visible(item.name)}
        </span>
        <Pill tone={LIVE_STATUS_TONES[item.status]}>{visible(item.status)}</Pill>
        {catchingUp ? <Pill tone="neutral">checking</Pill> : null}
        {onHistory === undefined ? null : (
          <button type="button" aria-label={visible(`History of ${item.name}`)} className="cursor-pointer text-ui-sm text-ink-secondary underline" onClick={() => onHistory(item.code)}>
            History
          </button>
        )}
      </div>
      {item['needs-user'] || item.badges.length > 0 ? (
        <div className="flex flex-wrap items-center gap-xs">
          {item['needs-user'] ? <Pill tone="info">Waits on you</Pill> : null}
          {item.badges.map((b, i) => (
            <Pill key={`${i}:${b.text}`} tone={b.tone}>
              {visible(b.text)}
            </Pill>
          ))}
        </div>
      ) : null}
      {item.description.map((line, i) => (
        <span key={`${i}:${line}`} className="text-ink">
          {visible(line)}
        </span>
      ))}
      {item.links.length > 0 ? (
        <div className="flex flex-wrap gap-md">
          {item.links.map((l, i) => (
            <button key={`${i}:${l.label}`} type="button" className="cursor-pointer text-ink underline" disabled={busy} onClick={() => void run({ name: 'live.link', args: { item: item.code, index: String(i) } })}>
              {visible(l.label)}
            </button>
          ))}
        </div>
      ) : null}
      {item.actions.length > 0 ? <div className="flex flex-wrap gap-xs pt-half">{buttons}</div> : null}
      {commands.map((a) => {
        const look = act(a);
        return (
          <div key={`cmd:${a.id}`} className="flex flex-col gap-half">
            <span className="break-all font-mono text-ui-sm text-ink-secondary">
              {visible(`${a.label}: ${a.line}, in ${a.folder}`)}
            </span>
            {look.level === 'needs-review' ? (
              <span className="text-ui-sm text-ink-secondary">
                {visible(look.raised === null ? `Review first. The router says: ${a.why}` : `Review first. The app asks you to review this: ${look.raised}. The router says: ${a.why}`)}
              </span>
            ) : null}
            {(() => {
              const end = ends.get(a.id);
              return end !== undefined && end.level === 'predefined' && end.kind === 'answer' ? (
                <div aria-label={visible(`After ${a.label}`)} className="border-l border-edge pl-md">
                  {answerBox(end)}
                </div>
              ) : null;
            })()}
          </div>
        );
      })}
      {commands.length > 0 ? <span className="text-ui-sm text-ink-secondary">A command opens Keel's terminal with its line typed; it runs when you press Return there.</span> : null}
      {catchingUp && commands.length > 0 ? <span className="text-ui-sm text-ink-secondary">Commands wait while the router catches up.</span> : null}
      {mine === null ? null : <RunPanel run={mine} action={action} />}
      {mark === undefined ? null : (
        <div className="flex flex-col gap-half">
          <p role="status" className={`m-0 font-medium ${mark.state === 'not-sent' || mark.state === 'refused' ? 'text-problem' : 'text-ink'}`}>
            {visible(deliveryText(mark, NO_ROUTER))}
          </p>
          {mark.state === 'not-sent' && mark.line !== null ? (
            <div className="flex flex-wrap items-center gap-xs">
              <span className="break-all font-mono text-ui-sm text-ink">{visible(mark.line)}</span>
              <Button disabled={busy} onClick={() => void run({ name: 'live.copy', args: mark.args })}>
                Copy
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {action.subject === item.code && action.note !== '' ? (
        <p role="status" className="m-0 font-medium text-ink">
          {visible(action.note)}
        </p>
      ) : null}
    </div>
  );
}
