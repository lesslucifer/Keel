// History (E-APPHIST.W2, UC-APP-10): the work as the router's store and the app's record keep it. The list, newest
// first - every item, those taken off Items too, and the owner's answers, presses and messages, and each router
// start - narrowed by time, kind and a text; and one item's page: as the store holds it now, its timeline (what was
// done on it, every field change, the owner's answers and presses) and its related items (its epic, its parts, the
// parts it depends on and those that depend on it). Nothing here runs an action: an item's actions are text, and a
// link only opens (history.link, as on Items). Every value is React text and passes visible().
import { useState, type ReactNode } from 'react';
import { HISTORY_KINDS, HISTORY_LIMITS, HISTORY_RANGES, RELATED_CAP, TIMELINE_CAP, type HistoryItem, type HistoryKind, type HistoryRange, type HistoryRow, type LiveStatus, type TimelineEntry } from '../../shared/contract.ts';
import { nextLimit } from '../limits.ts';
import { visible } from '../../shared/hidden.ts';
import { LIVE_STATUS_TONES } from '../../shared/live.ts';
import { useHistoryItem, useHistoryList, type ActionView, type HistoryFilter } from '../hooks.ts';
import { Button } from '../ui/Button.tsx';
import { Pill } from '../ui/LiveRow.tsx';
import { TextBox } from '../ui/TextBox.tsx';

const RANGE_WORDS: Record<HistoryRange, string> = { today: 'Today', '7d': '7 days', '30d': '30 days', all: 'All' };
const KIND_WORDS: Record<HistoryKind, string> = { all: 'Everything', items: 'Items', answers: 'Your answers', presses: 'Your presses', messages: 'Your messages' };
const ROW_WORDS: Record<HistoryRow['kind'], string> = { item: 'Item', answer: 'Your answer', press: 'Your press', message: 'Your message', run: 'Router' };
const HOW_WORDS = { parent: 'Under', child: 'Holds', 'depends on': 'Depends on', 'needed by': 'Needed by' } as const;

/** A time as a short local date and clock; the text itself when it does not read. */
export function whenOf(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** A status pill in its list colour; a status the app does not know is neutral. */
function StatusPill({ status }: { status: string }) {
  if (status === '') return null;
  const tone = Object.hasOwn(LIVE_STATUS_TONES, status) ? LIVE_STATUS_TONES[status as LiveStatus] : 'neutral';
  return <Pill tone={tone}>{visible(status)}</Pill>;
}

/** A group of buttons, the picked one pressed. */
function Choice<T extends string>({ label, values, words, value, onPick, disabled }: { label: string; values: readonly T[]; words: Record<T, string>; value: T; onPick: (v: T) => void; disabled: boolean }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-xs">
      <span className="text-ui-sm text-ink-secondary">{label}</span>
      {values.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          disabled={disabled}
          onClick={() => onPick(v)}
          className={`inline-flex h-control shrink-0 cursor-pointer items-center rounded-pill border px-md font-ui text-ui focus-visible:outline focus-visible:outline-primary ${v === value ? 'border-primary text-ink' : 'border-outline text-ink-secondary hover:bg-ink/hover'}`}
        >
          {words[v]}
        </button>
      ))}
    </div>
  );
}

function List({ project, filter, setFilter, onCode }: { project: string; filter: HistoryFilter; setFilter: (f: HistoryFilter) => void; onCode: (code: string) => void }) {
  const { list, error } = useHistoryList(project, filter);
  const [typed, setTyped] = useState(filter.text);
  const find = () => setFilter({ ...filter, text: typed.trim(), limit: HISTORY_LIMITS[0] });
  return (
    <div className="flex flex-col gap-xl">
      <div className="flex flex-col gap-sm">
        <Choice label="When" values={HISTORY_RANGES} words={RANGE_WORDS} value={filter.range} disabled={false} onPick={(range) => setFilter({ ...filter, range, limit: HISTORY_LIMITS[0] })} />
        <Choice label="What" values={HISTORY_KINDS} words={KIND_WORDS} value={filter.kind} disabled={false} onPick={(kind) => setFilter({ ...filter, kind, limit: HISTORY_LIMITS[0] })} />
        <div className="flex flex-wrap items-end gap-xs">
          <div className="min-w-0 flex-1">
            <TextBox label="Find a text (a code, a name, a note, your words)" value={typed} onChange={setTyped} disabled={false} maxLength={1000} onEnter={find} />
          </div>
          <Button disabled={false} onClick={find}>
            Find
          </Button>
          {filter.text === '' ? null : (
            <Button
              disabled={false}
              onClick={() => {
                setTyped('');
                setFilter({ ...filter, text: '', limit: HISTORY_LIMITS[0] });
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </div>
      {list?.problem == null ? null : (
        <p role="alert" className="m-0 font-medium text-problem">
          {visible(`Part of the history could not be read: ${list.problem}`)}
        </p>
      )}
      {error === '' ? null : (
        <p role="alert" className="m-0 font-medium text-problem">
          {visible(error)}
        </p>
      )}
      {list === null ? (
        error === '' ? <p className="m-0 text-ink-secondary">Loading…</p> : null
      ) : list.rows.length === 0 ? (
        <p className="m-0 text-ink-secondary">Nothing in this time and kind{filter.text === '' ? '' : ' with that text'}.</p>
      ) : (
        <ol aria-label="History" className="m-0 flex flex-col divide-y divide-line rounded-card border border-edge bg-card px-xl py-half">
          {list.rows.map((r) => (
            <li key={r.key} className="flex flex-col gap-half py-row">
              <div className="flex flex-wrap items-center gap-xs">
                <span className="text-ui-sm text-ink-secondary">{visible(`${whenOf(r.at)} · ${ROW_WORDS[r.kind]}`)}</span>
                {r.code === null ? null : (
                  <button type="button" className="cursor-pointer font-ui text-ink underline" onClick={() => onCode(r.code as string)}>
                    {visible(r.kind === 'item' && r.name !== null && r.name !== '' ? r.name : r.code)}
                  </button>
                )}
                {r.status === null ? null : <StatusPill status={r.status} />}
                {r.left ? <Pill tone="neutral">left Items</Pill> : null}
              </div>
              <span className="text-ink">{visible(r.text)}</span>
            </li>
          ))}
        </ol>
      )}
      {list !== null && list.more ? (
        filter.limit === HISTORY_LIMITS[HISTORY_LIMITS.length - 1] ? (
          <p className="m-0 text-ink-secondary">More rows wait: narrow the time, the kind or the text.</p>
        ) : (
          <div className="flex">
            <Button disabled={false} onClick={() => setFilter({ ...filter, limit: nextLimit(filter.limit) })}>
              Show more
            </Button>
          </div>
        )
      ) : null}
    </div>
  );
}

const WHO: Record<string, string> = { you: 'You', router: 'Router', watchdog: 'Watchdog' };
const whoOf = (by: string | null): string | null => (by === null ? null : (WHO[by] ?? by));

function Entry({ e }: { e: TimelineEntry }) {
  const who = whoOf(e.by);
  return (
    <li className="flex flex-col gap-half py-row">
      <span className="text-ui-sm text-ink-secondary">{visible(`${whenOf(e.at)}${who === null ? '' : ` · ${who}`}`)}</span>
      <span className={e.kind === 'alert' ? 'font-medium text-ink' : 'text-ink'}>{visible(e.text)}</span>
      {e.lines.map((l, i) => (
        <span key={`${i}:${l}`} className="break-words text-ui-sm text-ink-secondary">
          {visible(l)}
        </span>
      ))}
    </li>
  );
}

function Page({ project, code, action, onCode, onBack }: { project: string; code: string; action: ActionView; onCode: (code: string) => void; onBack: () => void }) {
  const { item, error } = useHistoryItem(project, code);
  const back = (
    <div className="flex">
      <Button disabled={false} onClick={onBack}>
        Back to the list
      </Button>
    </div>
  );
  if (item === null) {
    return (
      <div className="flex flex-col gap-xl">
        {back}
        {error === '' ? (
          <p className="m-0 text-ink-secondary">Loading…</p>
        ) : (
          <p role="alert" className="m-0 font-medium text-problem">
            {visible(error)}
          </p>
        )}
      </div>
    );
  }
  if (!item.found) {
    return (
      <div className="flex flex-col gap-xl">
        {back}
        <p role="alert" className="m-0 font-medium text-problem">
          {visible(`No history for ${code}: ${item.why ?? 'not found'}`)}
        </p>
      </div>
    );
  }
  return <ItemPage item={item} project={project} action={action} onCode={onCode} back={back} />;
}

function ItemPage({ item, project, action, onCode, back }: { item: HistoryItem; project: string; action: ActionView; onCode: (code: string) => void; back: ReactNode }) {
  return (
    <div className="flex flex-col gap-xl">
      {back}
      <div role="group" aria-labelledby="history-item" className="flex flex-col gap-half">
        <div className="flex flex-wrap items-center gap-xs">
          <h2 id="history-item" className="m-0 font-serif text-section font-regular text-ink">
            {visible(item.name === '' ? item.code : item.name)}
          </h2>
          <StatusPill status={item.status} />
          {item.type === '' ? null : <Pill tone="neutral">{visible(item.type)}</Pill>}
          {item.left === null ? <Pill tone="info">on Items</Pill> : <Pill tone="neutral">left Items</Pill>}
        </div>
        <span className="text-ui-sm text-ink-secondary">
          {visible(`${item.code}${item.created === null ? '' : ` · put on Items ${whenOf(item.created)}`}${item.left === null ? '' : ` · taken off ${whenOf(item.left)}`}`)}
        </span>
        {item.problem === null ? null : (
          <p role="alert" className="m-0 font-medium text-problem">
            {visible(`Your answers and presses on it could not be read: ${item.problem}`)}
          </p>
        )}
        {item.unreadable === null ? null : (
          <p role="alert" className="m-0 font-medium text-problem">
            {visible(`The app no longer reads this item (${item.unreadable}): it is shown as the store holds it, as text.`)}
          </p>
        )}
        {item.badges.length === 0 ? null : (
          <div className="flex flex-wrap items-center gap-xs">
            {item.badges.map((b, i) => (
              <Pill key={`${i}:${b.text}`} tone={b.tone === 'info' || b.tone === 'good' || b.tone === 'warn' || b.tone === 'bad' ? b.tone : 'neutral'}>
                {visible(b.text)}
              </Pill>
            ))}
          </div>
        )}
        {item.description.map((l, i) => (
          <span key={`${i}:${l}`} className="text-ink">
            {visible(l)}
          </span>
        ))}
        {item.links.length === 0 ? null : (
          <div className="flex flex-wrap gap-md">
            {item.links.map((l, i) => (
              <button key={`${i}:${l.label}`} type="button" className="cursor-pointer text-ink underline" disabled={action.busy} onClick={() => void action.run({ name: 'history.link', args: { project, item: item.code, index: String(i) } })}>
                {visible(l.label)}
              </button>
            ))}
          </div>
        )}
        {item.actions.length === 0 ? null : <span className="text-ui-sm text-ink-secondary">{visible(`Its actions, pressed only on Items: ${item.actions.join(', ')}`)}</span>}
        {item.message === null ? null : <span className="text-ink">{visible(`It answers your message ${item.message.id}: ${item.message.text}`)}</span>}
        {action.subject === item.code && action.note !== '' ? (
          <p role="status" className="m-0 font-medium text-ink">
            {visible(action.note)}
          </p>
        ) : null}
      </div>
      <section className="flex flex-col gap-sm">
        <h3 className="m-0 font-serif text-section font-regular text-ink">Related</h3>
        {item.related.length === 0 ? (
          <p className="m-0 text-ink-secondary">No epic, part or dependency.</p>
        ) : (
          <ul aria-label="Related" className="m-0 flex flex-col divide-y divide-line rounded-card border border-edge bg-card px-xl py-half">
            {item.related.map((r) => (
              <li key={`${r.how}:${r.code}`} className="flex flex-wrap items-center gap-xs py-row">
                <span className="text-ui-sm text-ink-secondary">{HOW_WORDS[r.how]}</span>
                {r.status === '' ? (
                  <span className="text-ink">{visible(`${r.code} (${r.name})`)}</span>
                ) : (
                  <button type="button" className="cursor-pointer font-ui text-ink underline" onClick={() => onCode(r.code)}>
                    {visible(r.name === '' ? r.code : r.name)}
                  </button>
                )}
                <StatusPill status={r.status} />
                {r.left ? <Pill tone="neutral">left Items</Pill> : null}
              </li>
            ))}
          </ul>
        )}
        {item.relatedCut ? <p className="m-0 text-ink-secondary">{`Its related items are cut at ${RELATED_CAP} of a kind.`}</p> : null}
      </section>
      <section className="flex flex-col gap-sm">
        <h3 className="m-0 font-serif text-section font-regular text-ink">Timeline</h3>
        {item.timeline.length === 0 ? (
          <p className="m-0 text-ink-secondary">Nothing recorded on it yet.</p>
        ) : (
          <ol aria-label="Timeline" className="m-0 flex flex-col divide-y divide-line rounded-card border border-edge bg-card px-xl py-half">
            {item.timeline.map((e, i) => (
              <Entry key={`${i}:${e.at}`} e={e} />
            ))}
          </ol>
        )}
        {item.cut ? <p className="m-0 text-ink-secondary">{`Its timeline is cut at ${TIMELINE_CAP.toLocaleString('en-US')} entries of a kind.`}</p> : null}
      </section>
    </div>
  );
}

/** The History screen: the list, or the item `code` names; `onCode` moves between them (null: the list). */
export function History({ project, action, code, onCode }: { project: string | null; action: ActionView; code: string | null; onCode: (code: string | null) => void }) {
  const [filter, setFilter] = useState<HistoryFilter>({ range: '7d', kind: 'all', text: '', limit: HISTORY_LIMITS[0] });
  if (project === null) return <p className="m-0 text-ink-secondary">No project is listed. Add one on the Projects screen.</p>;
  if (code !== null) return <Page project={project} code={code} action={action} onCode={onCode} onBack={() => onCode(null)} />;
  return <List project={project} filter={filter} setFilter={setFilter} onCode={onCode} />;
}
