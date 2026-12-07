/**
 * ItemDetail — one item in full inside the popup, in the owner's order: what to do, its links, what it is, who works on it, then its history and related items folded.
 * @tier T3 — a panel the Board composes inside the popup: it orders an item's sections and steps, and owns no one Keel mapping
 * @use the popup's content for one item: an epic, a work unit, a step or an alert of the store
 * @avoid one item drawn in the graph — use Tile · one alert in the right pane — use NoticeCard · an item's buttons alone — use ActionRow
 * @states epic · work unit · step · alert · gone item · with worker · no worker · with a problem · waiver steps · running · ran · history reading · history not read · off · long value wraps
 * @madeof Section · Fold · StatusPill · Pill · ActionRow · Button · TextBox · Link · ProblemLine
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Delivery } from '../../shared/router.ts';
import type { UnitView } from '../hooks.ts';
import type { HistoryItemView } from '../hooks.ts';
import { historyLines, type Detail, type DetailStep } from '../detail.ts';
import { deliveryWords } from '../notices.ts';
import { ActionRow } from './ActionRow.tsx';
import { Button } from './Button.tsx';
import { Fold } from './Fold.tsx';
import { Link } from './Link.tsx';
import { Pill } from './Pill.tsx';
import { ProblemLine } from './ProblemLine.tsx';
import { Section } from './Section.tsx';
import { StatusPill, pillTone } from './StatusPill.tsx';
import { TextBox } from './TextBox.tsx';

/** A press inside the popup: an action, a choice or text, a waiver step, Sign off, Code changes or Copy. */
export type DetailAct =
  | { id: string; step: 'run' }
  | { id: string; step: 'choice'; choice: string }
  | { id: string; step: 'text'; text: string }
  | { id: string; step: 'waive'; reason: string }
  | { id: string; step: 'waive-confirm'; reason: string; code: string }
  | { id: string; step: 'accept'; code: string }
  | { id: string; step: 'sign' }
  | { id: string; step: 'changes' }
  | { id: string; step: 'copy'; choice?: string; text?: string };

export interface ItemDetailProps {
  /** The item as detail.ts made it: its marks, actions, steps, links, description, epic, workers. */
  detail: Detail;
  /** history.item's timeline and related items, or reading, or why not. */
  history: HistoryItemView;
  /** unit.get's review and gate for a sign-off whose review is not a PASS. */
  unit: UnitView;
  /** The item's answer delivery, or null. */
  delivery: Delivery | null;
  /** The last request's answer in words when it named this item, else ''. */
  note: string;
  /** The action whose step takes the focus when the popup opened from a tile's button, or null. */
  at: string | null;
  /** The clock a running time counts from. */
  now: Date;
  onAct: (act: DetailAct) => void;
  /** A link pressed, with its index. */
  onOpenLink: (index: number) => void;
  /** A related item's name pressed. */
  onOpenItem: (code: string) => void;
  /** A build mismatch: every control off; the folds still open. */
  off?: boolean;
}

const more = (text: string): ReactNode => <p className="m-0 break-words text-ui-sm text-ink">{text}</p>;
const quiet = (text: string): ReactNode => <p className="m-0 break-words text-legal text-ink-secondary">{text}</p>;

/** The review and the gate in words, or why they could not be read. */
function reviewWords(unit: UnitView): { problem: string | null; lines: string[] } {
  if (unit.answer === null) return { problem: unit.error === '' ? null : unit.error, lines: unit.error === '' ? ['Reading the review…'] : [] };
  if (!unit.answer.found) return { problem: unit.answer.why, lines: [] };
  const { review, gate } = unit.answer.unit;
  const reviewLine =
    review === null
      ? 'No review on this tip.'
      : review.verdict === 'PASS'
        ? 'The review passed.'
        : review.verdict === 'FAIL'
          ? `The review did not pass: ${review.blockers} blockers, ${review.importants} importants.`
          : review.verdict === 'WAIVED'
            ? 'The review waived it.'
            : 'The review cannot be read.';
  const reds = gate.checks.filter((c) => c.verdict === 'red').length;
  const gateLine =
    gate.verdict === null
      ? 'The gate could not be read.'
      : gate.verdict === 'green'
        ? 'The gate is green.'
        : gate.verdict === 'red'
          ? `The gate is red: ${reds} of ${gate.checks.length} checks.`
          : gate.verdict === 'waived'
            ? 'The gate has waived checks.'
            : 'The gate is exempt.';
  return { problem: gate.problem, lines: [reviewLine, gateLine] };
}

/** A step that takes the focus when the popup opened at it. */
function Step({ id, at, children }: { id: string; at: string | null; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (at !== id) return;
    box.current?.querySelector<HTMLElement>('input, button')?.focus();
  }, [at, id]);
  return (
    <div ref={box} className="flex flex-col gap-xs">
      {children}
    </div>
  );
}

export function ItemDetail({ detail, history, unit, delivery, note, at, now, onAct, onOpenLink, onOpenItem, off = false }: ItemDetailProps) {
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const [relatedOpen, setRelatedOpen] = useState(false);
  const typed = (key: string): string => texts[key] ?? '';
  const type = (key: string, value: string) => setTexts((all) => ({ ...all, [key]: value }));

  // An answer that arrived clears the box it was typed in, as NoticeCard's does.
  useEffect(() => {
    if (delivery === null || (delivery.state !== 'sent' && delivery.state !== 'read')) return;
    const key = `${delivery.args.action}:answer`;
    setTexts((all) => (all[key] === delivery.answer ? { ...all, [key]: '' } : all));
  }, [delivery]);
  const body = historyLines(history.item);
  const related = history.item?.related ?? [];
  const unitWords = reviewWords(unit);

  const command = (step: DetailStep): ReactNode => {
    const act = step.act;
    if (act.level === 'predefined') return null;
    return (
      <>
        {more(`${act.label}: ${act.line}, in ${act.folder}`)}
        {act.limit === undefined ? null : quiet(`up to ${act.limit} minutes`)}
        {act.level === 'needs-review' ? (
          <>
            {more('Review first.')}
            {quiet(act.why)}
            {step.raised === null ? null : quiet(`The app raised it: ${step.raised}.`)}
          </>
        ) : null}
        <ActionRow actions={[step.entry]} now={now} onPress={() => onAct({ id: act.id, step: 'run' })} off={off || step.entry.off || detail.catchingUp} />
        {detail.catchingUp ? quiet('Commands wait while the router catches up.') : null}
      </>
    );
  };

  const ruleCommit = (step: DetailStep): ReactNode => {
    const act = step.act;
    if (act.level !== 'predefined' || act.kind !== 'rule-commit') return null;
    const key = `${act.id}:message`;
    const message = typed(key);
    return (
      <>
        <TextBox label="Commit message" value={message} onChange={(value) => type(key, value)} off={off} onEnter={() => (message.trim() === '' ? undefined : onAct({ id: act.id, step: 'text', text: message }))} />
        <ActionRow actions={[step.entry]} now={now} onPress={() => onAct({ id: act.id, step: 'text', text: message })} off={off || step.entry.off || message.trim() === ''} />
      </>
    );
  };

  const signOff = (step: DetailStep): ReactNode => {
    const act = step.act;
    if (act.level !== 'predefined' || act.kind !== 'sign-off' || step.unit === null) return null;
    const waived = unit.answer !== null && unit.answer.found && unit.answer.unit.review?.verdict === 'WAIVED';
    const reason = typed(`${act.id}:reason`);
    const code = typed(`${act.id}:code`);
    return (
      <>
        {unitWords.problem === null ? null : <ProblemLine text={unitWords.problem} />}
        {unitWords.lines.map((line) => more(line))}
        <div className="flex flex-wrap">
          <Button label="Code changes" onPress={() => onAct({ id: act.id, step: 'changes' })} small off={off} />
        </div>
        {waived ? (
          <>
            {quiet('The code keel showed')}
            <TextBox label="The code keel showed" value={code} onChange={(value) => type(`${act.id}:code`, value)} off={off} />
            <div className="flex flex-wrap">
              <Button label="Accept the waiver…" onPress={() => onAct({ id: act.id, step: 'accept', code })} small off={off || code.trim() === ''} />
            </div>
          </>
        ) : (
          <>
            {quiet('Why the review is waived')}
            <TextBox label="Why the review is waived" value={reason} onChange={(value) => type(`${act.id}:reason`, value)} off={off} />
            <div className="flex flex-wrap">
              <Button label="Show the waiver…" onPress={() => onAct({ id: act.id, step: 'waive', reason })} small off={off || reason.trim() === ''} />
            </div>
            {quiet('The code keel showed')}
            <TextBox label="The code keel showed" value={code} onChange={(value) => type(`${act.id}:code`, value)} off={off} />
            <div className="flex flex-wrap">
              <Button label="Confirm the waiver…" onPress={() => onAct({ id: act.id, step: 'waive-confirm', reason, code })} small off={off || reason.trim() === '' || code.trim() === ''} />
            </div>
          </>
        )}
        <ActionRow actions={[step.entry]} now={now} onPress={() => onAct({ id: act.id, step: 'sign' })} off={off || step.entry.off} />
      </>
    );
  };

  const answer = (step: DetailStep): ReactNode => {
    const act = step.act;
    if (act.level !== 'predefined' || act.kind !== 'answer') return null;
    const key = `${act.id}:answer`;
    const text = typed(key);
    const sending = delivery?.state === 'sending';
    const words = delivery === null ? null : deliveryWords(delivery);
    const send = () => {
      if (text.trim() === '') return;
      onAct({ id: act.id, step: 'text', text });
    };
    return (
      <>
        {more(act.prompt)}
        <div className="flex flex-wrap gap-xs">
          {act.choices.map((choice) => (
            <Button key={choice} label={choice} onPress={() => onAct({ id: act.id, step: 'choice', choice })} small busy={sending} off={off} />
          ))}
        </div>
        {act.typed ? (
          <div className="flex flex-wrap items-center gap-xs">
            <div className="min-w-0 flex-1">
              <TextBox label="Answer" value={text} onChange={(value) => type(key, value)} onEnter={send} off={off} />
            </div>
            <Button label="Send" onPress={send} small busy={sending} off={off || text.trim() === ''} />
          </div>
        ) : null}
        {delivery === null ? null : delivery.state === 'not-sent' || delivery.state === 'refused' ? (
          <>
            <ProblemLine text={words} />
            {delivery.state === 'not-sent' && delivery.line !== null ? (
              <div className="flex flex-col items-start gap-half">
                {more(delivery.line)}
                <Button
                  label="Copy"
                  onPress={() => onAct({ id: act.id, step: 'copy', ...(delivery.args.choice !== undefined ? { choice: delivery.args.choice } : { text: delivery.args.text ?? '' }) })}
                  small
                  off={off}
                />
              </div>
            ) : null}
          </>
        ) : (
          quiet(words ?? '')
        )}
      </>
    );
  };

  const stepBody = (step: DetailStep): ReactNode => command(step) ?? ruleCommit(step) ?? signOff(step) ?? answer(step);

  const noActions = detail.gone === null ? 'No actions' : 'No actions: the item is gone.';
  const actionsShown = detail.gone !== null ? false : detail.actions.length > 0 || detail.steps.length > 0;

  return (
    <div className="flex flex-col gap-md">
      <Section>
        <div className="flex flex-wrap items-center gap-xs">
          <span className="font-medium text-ui text-ink">{detail.kind}</span>
          {detail.status === null ? null : <StatusPill status={detail.status} compact />}
          {detail.badges.map((badge, at2) => (
            <Pill key={`${at2}-${badge.text}`} text={badge.text} tone={pillTone(badge.tone)} compact />
          ))}
          {detail.waits ? <Pill text="Waits on you" tone="warn" compact /> : null}
          {detail.gone === null ? null : <Pill text={detail.gone} tone="missing" compact />}
        </div>
        <ProblemLine text={detail.problem} />
      </Section>

      <Section label="Actions">
        {actionsShown ? (
          <>
            {detail.actions.length === 0 ? null : <ActionRow actions={detail.actions} now={now} lead onPress={(id) => onAct({ id, step: 'run' })} off={off} />}
            {detail.steps.map((step) => (
              <Section key={step.act.id} label={step.act.label}>
                <Step id={step.act.id} at={at}>
                  {stepBody(step)}
                </Step>
              </Section>
            ))}
          </>
        ) : (
          quiet(noActions)
        )}
        {note === '' ? null : quiet(note)}
      </Section>

      <Section label="Links">
        {detail.links.length === 0 ? (
          quiet('No links')
        ) : (
          <div className="flex flex-col items-start gap-half">
            {detail.links.map((label, at2) =>
              off ? (
                <span key={`${at2}-${label}`} className="break-words text-ui-sm text-ink-secondary underline opacity-disabled">
                  {label}
                </span>
              ) : (
                <Link key={`${at2}-${label}`} label={label} onOpen={() => onOpenLink(at2)} />
              ),
            )}
          </div>
        )}
      </Section>

      <Section label="What it is">
        {detail.description.map((line) => more(line))}
        {detail.dependsOn.length === 0 ? null : more(`Depends on: ${detail.dependsOn.map((d) => (d.outside ? `${d.name} (outside this graph)` : d.name)).join(' · ')}`)}
        {detail.epic === null ? null : more(`Epic: ${detail.epic}`)}
        {quiet('Checks –')}
      </Section>

      <Section label="Who works on it">
        {detail.workers.length === 0
          ? quiet('No worker')
          : detail.workers.map((worker) => (
              <p key={worker.name} className="m-0 break-words text-legal text-ink-secondary">
                {`${worker.name} · ${worker.word}`}
              </p>
            ))}
      </Section>

      <Section>
        <Fold title={`History (${body.lines.length})`} open={historyOpen} onToggle={() => setHistoryOpen((open) => !open)}>
          {history.item === null && history.error === '' ? (
            quiet('Reading the history…')
          ) : history.error !== '' ? (
            <ProblemLine text="The history could not be read." detail={history.error} />
          ) : body.problem !== null ? (
            <ProblemLine text={body.problem} />
          ) : body.lines.length === 0 ? (
            quiet('Nothing yet.')
          ) : (
            <div className="flex flex-col gap-xs">
              {body.lines.map((entry, at2) => (
                <div key={`${at2}-${entry.time}`} className="flex flex-col gap-half">
                  <p className="m-0 break-words text-ui-sm text-ink">
                    <span className="text-ink-secondary">{entry.time}</span>
                    {entry.who === null ? '' : ` · ${entry.who}`}
                    {` · ${entry.text}`}
                  </p>
                  {entry.lines.map((line, at3) => (
                    <p key={`${at3}-${line}`} className="m-0 break-words pl-md text-legal text-ink-secondary">
                      {line}
                    </p>
                  ))}
                </div>
              ))}
              {body.cut ? quiet('The store cut this timeline at its cap.') : null}
            </div>
          )}
        </Fold>
      </Section>

      <Section>
        <Fold title={`Related items (${related.length})`} open={relatedOpen} onToggle={() => setRelatedOpen((open) => !open)}>
          {related.length === 0 ? (
            quiet('Nothing related.')
          ) : (
            <div className="flex flex-col gap-xs">
              {related.map((item) => (
                <div key={`${item.how}-${item.code}`} className="flex flex-wrap items-center gap-xs">
                  <span className="break-words text-legal text-ink-secondary">{`${item.how} ·`}</span>
                  {off ? (
                    <span className="break-words text-ui-sm text-ink-secondary underline opacity-disabled">{item.name}</span>
                  ) : (
                    <Link label={item.name} onOpen={() => onOpenItem(item.code)} />
                  )}
                  <StatusPill status={item.status} compact />
                  {item.left ? <Pill text="Gone" tone="missing" compact /> : null}
                </div>
              ))}
            </div>
          )}
        </Fold>
      </Section>
    </div>
  );
}
