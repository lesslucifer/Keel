/**
 * Notices — the right pane's list: every alert the router told, from its log and its store, newest first, 20 at a time with Show more.
 * @tier T3 — a panel the Board composes on its right: it orders alerts, and owns no one Keel mapping
 * @use the right pane's list: every alert, newest first
 * @avoid one alert alone — use NoticeCard · the picked root item's graph — use Graph
 * @states list · empty · reading · more to show · link refused · long value wraps
 * @madeof Section · NoticeCard · Button
 */
import type { Delivery } from '../../shared/router.ts';
import { PAGE_SIZE, page, type NoticeAnswer, type NoticeEntry } from '../notices.ts';
import { Button } from './Button.tsx';
import { NoticeCard } from './NoticeCard.tsx';
import { Section } from './Section.tsx';

export interface NoticesProps {
  /** The merged, ordered list from notices.ts, each with whether it is unread. */
  alerts: readonly NoticeEntry[];
  /** How many cards show: 20 at first, then 20 more per Show more. */
  shown?: number;
  onShowMore: () => void;
  /** True before the first read. */
  reading: boolean;
  /** Each item's answer delivery, by item code. */
  deliveries: ReadonlyMap<string, Delivery>;
  /** An answer pressed on a card. */
  onAnswer: (alert: NoticeEntry, answer: NoticeAnswer) => void;
  /** Copy on a card. */
  onCopy: (alert: NoticeEntry) => void;
  /** A link on a card, with the item and the index. */
  onOpenLink: (alert: NoticeEntry, index: number) => void;
  /** Another action pressed on a card, with the item and the action. */
  onPressAction: (alert: NoticeEntry, id: string) => void;
  /** The clock a running action counts from. */
  now: Date;
  /** The answer of the last link press in the pane, in words. */
  note: string;
  /** The picked card's key. */
  picked: string | null;
  /** A card pressed. */
  onPick: (key: string) => void;
  /** A build mismatch, passed to every card. */
  off?: boolean;
}

export function Notices({ alerts, shown = PAGE_SIZE, onShowMore, reading, deliveries, onAnswer, onCopy, onOpenLink, onPressAction, now, note, picked, onPick, off = false }: NoticesProps) {
  const cards = page(alerts, shown);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-half">
      <Section label="Alerts">
        {note === '' ? null : <p className="m-0 break-words text-ui-sm text-ink-secondary">{note}</p>}
      </Section>
      {reading ? (
        <p className="m-0 break-words text-ui-sm text-ink-secondary">Reading the project…</p>
      ) : alerts.length === 0 ? (
        <p className="m-0 break-words text-ui-sm text-ink-secondary">No alerts yet.</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-xs overflow-y-auto">
          {cards.map((alert) => (
            <NoticeCard
              key={alert.key}
              alert={alert}
              unread={alert.unread}
              delivery={alert.item === null ? null : (deliveries.get(alert.item) ?? null)}
              onAnswer={(answer) => onAnswer(alert, answer)}
              onCopy={() => onCopy(alert)}
              onOpenLink={(index) => onOpenLink(alert, index)}
              onPressAction={(id) => onPressAction(alert, id)}
              now={now}
              picked={picked === alert.key}
              onPick={() => onPick(alert.key)}
              off={off}
            />
          ))}
          {alerts.length > cards.length ? (
            <div className="flex">
              <Button label="Show more" onPress={onShowMore} small />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
