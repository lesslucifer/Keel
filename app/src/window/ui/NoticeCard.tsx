/**
 * NoticeCard — one alert in the right pane, from the router's log or its store, with everything it has and nothing cut, answered on the card when it asks.
 * @tier T2 — owns how an alert reads: which facts, in which order, in which words, and how an answer and its delivery show
 * @use one alert in the right pane, from the log or the store, answered on the card when it asks
 * @avoid an item drawn in the graph — use Tile · one root item in the left pane — use RootCard
 * @states alert from the log · alert from the store · question · unread · read · waits on you · sending · sent · not sent · with a problem · picked · running · ended · off · long value wraps
 * @madeof Card · StatusPill · Pill · Button · TextBox · Link · ProblemLine · ActionRow
 */
import { useEffect, useState } from 'react';
import type { Delivery } from '../../shared/router.ts';
import { deliveryWords, timeText, type NoticeAnswer, type NoticeEntry } from '../notices.ts';
import { ActionRow } from './ActionRow.tsx';
import { Button } from './Button.tsx';
import { Card } from './Card.tsx';
import { Link } from './Link.tsx';
import { Pill } from './Pill.tsx';
import { ProblemLine } from './ProblemLine.tsx';
import { StatusPill, pillTone } from './StatusPill.tsx';
import { TextBox } from './TextBox.tsx';

export interface NoticeCardProps {
  /** What to draw: a log alert or a store row with everything it holds. */
  alert: NoticeEntry;
  /** The owner has not read it yet: a New mark. */
  unread: boolean;
  /** The item's answer delivery, or null. */
  delivery: Delivery | null;
  /** A choice or a typed text for the answer action. */
  onAnswer: (answer: NoticeAnswer) => void;
  /** Copy on a not-sent line for a router outside the app. */
  onCopy: () => void;
  /** A link pressed, with its index in the item's links. */
  onOpenLink: (index: number) => void;
  /** Another action's button pressed; the Board runs it or opens the popup at its step. */
  onPressAction: (id: string) => void;
  /** The clock a running action counts from. */
  now: Date;
  picked: boolean;
  onPick: () => void;
  /** A build mismatch: every control off; the press still picks. */
  off?: boolean;
}

/** The card's accessible name: the kind, the time, the code or the work unit when there is one, and the headline. */
export function noticeLabel(alert: NoticeEntry, now: Date = new Date()): string {
  const named = alert.code ?? alert.wu;
  const head = `${alert.kind} ${timeText(alert.at, now)}${named === null ? '' : ` ${named}`}`;
  return alert.headline === '' ? head : `${head}: ${alert.headline}`;
}

export function NoticeCard({ alert, unread, delivery, onAnswer, onCopy, onOpenLink, onPressAction, now, picked, onPick, off = false }: NoticeCardProps) {
  const [typed, setTyped] = useState('');
  const sending = delivery?.state === 'sending';
  const answer = alert.answer;

  useEffect(() => {
    if (delivery !== null && (delivery.state === 'sent' || delivery.state === 'read') && delivery.answer === typed) setTyped('');
  }, [delivery, typed]);

  const send = () => {
    if (typed.trim() === '') return;
    if (answer !== null) onAnswer({ action: answer.id, text: typed });
  };

  const words = delivery === null ? null : deliveryWords(delivery);
  const foot = (
    <>
      {answer === null ? null : (
        <div className="flex flex-col gap-xs">
          <p className="m-0 break-words text-ui-sm text-ink">{answer.prompt}</p>
          <div className="flex flex-wrap gap-xs">
            {answer.choices.map((choice) => (
              <Button key={choice} label={choice} onPress={() => onAnswer({ action: answer.id, choice })} small busy={sending} off={off} />
            ))}
          </div>
          {answer.typed ? (
            <div className="flex flex-wrap items-center gap-xs">
              <div className="min-w-0 flex-1">
                <TextBox label="Answer" value={typed} onChange={setTyped} onEnter={send} off={off} />
              </div>
              <Button label="Send" onPress={send} small busy={sending} off={off || typed.trim() === ''} />
            </div>
          ) : null}
          {delivery === null ? null : delivery.state === 'not-sent' || delivery.state === 'refused' ? (
            <>
              <ProblemLine text={words} />
              {delivery.state === 'not-sent' && delivery.line !== null ? (
                <div className="flex flex-col items-start gap-half">
                  <p className="m-0 break-words text-ui-sm text-ink">{delivery.line}</p>
                  <Button label="Copy" onPress={onCopy} small off={off} />
                </div>
              ) : null}
            </>
          ) : (
            <p className="m-0 break-words text-ui-sm text-ink-secondary">{words}</p>
          )}
        </div>
      )}
      {alert.links.length === 0 ? null : (
        <div className="flex flex-col items-start gap-half">
          {alert.links.map((label, at) =>
            off ? (
              <span key={`${at}-${label}`} className="break-words text-ui-sm text-ink-secondary underline opacity-disabled">
                {label}
              </span>
            ) : (
              <Link key={`${at}-${label}`} label={label} onOpen={() => onOpenLink(at)} />
            ),
          )}
        </div>
      )}
      {alert.actions.length === 0 ? null : <ActionRow actions={alert.actions} now={now} onPress={onPressAction} off={off} />}
    </>
  );

  return (
    <Card label={noticeLabel(alert)} onPress={onPick} picked={picked} foot={foot}>
      <div className="flex flex-wrap items-center gap-xs">
        <span className="font-medium text-ui text-ink">{alert.kind}</span>
        <span className="text-legal text-ink-secondary">{timeText(alert.at)}</span>
        {alert.status === null ? null : <StatusPill status={alert.status} compact />}
        {alert.badges.map((badge, at) => (
          <Pill key={`${at}-${badge.text}`} text={badge.text} tone={pillTone(badge.tone)} compact />
        ))}
        {unread ? <Pill text="New" tone="set" compact /> : null}
        {alert.waits ? <Pill text="Waits on you" tone="warn" compact /> : null}
      </div>
      <ProblemLine text={alert.problem} />
      {alert.headline === '' ? null : <p className="m-0 break-words font-ui text-ui-sm text-ink">{alert.headline}</p>}
      {alert.lines.map((line, at) => (
        <p key={`${at}-${line}`} className="m-0 break-words text-ui-sm text-ink">
          {line}
        </p>
      ))}
    </Card>
  );
}
