// The owner's messages to the router on Items (E-APPTALK.W2, backlog A28): a box at the top, "Tell the router",
// one line of 1-1,000 characters by the answer rule, Send or Return; under it his messages, newest first, five shown
// and the rest of the 50 behind Show older. Each shows its text, when he sent it and its state: Sending; Sent at a
// time; Answered at a time once the router's reply item reply-<id> shows, that item drawn right under it (and not
// in the list); Not sent with why and what to do, and for a router started outside the app the line to type with
// Copy (the main part rebuilds that line: the window never puts its own text on the clipboard).
import { useState } from 'react';
import type { LiveRow as Row, OwnerMessage, Run } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { ANSWER_CAP, answerTextOk, NO_ROUTER_MESSAGE } from '../../shared/live.ts';
import { clockOf, messageText, messageUnsent } from '../../shared/router.ts';
import type { ActionView, MessagesView } from '../hooks.ts';
import { Button } from './Button.tsx';
import { LiveRow } from './LiveRow.tsx';
import { TextBox } from './TextBox.tsx';

/** How many messages show before Show older (the W2 plan, open point 2). */
export const MESSAGES_SHOWN = 5;

/** The messages newest first: five, or all when `older` is open. */
export function shownMessages(list: readonly OwnerMessage[], older: boolean): OwnerMessage[] {
  const newest = [...list].reverse();
  return older ? newest : newest.slice(0, MESSAGES_SHOWN);
}

export function Messages({ project, messages, replies, action, catchingUp, runs, onUnit }: { project: string; messages: MessagesView; replies: ReadonlyMap<string, Row[]>; action: ActionView; catchingUp: boolean; runs: readonly Run[]; onUnit?: ((id: string) => void) | undefined }) {
  const [text, setText] = useState('');
  const [older, setOlder] = useState(false);
  const sending = messages.sending !== null;
  const ok = answerTextOk(text);
  const send = () => {
    if (!ok || sending || action.busy) return;
    const words = text;
    void messages.send(words).then((kept) => {
      if (kept) setText((t) => (t === words ? '' : t));
    });
  };
  const shown = shownMessages(messages.list, older);
  const hidden = messages.list.length - shown.length;
  return (
    <div role="form" aria-label="Your messages to the router" className="flex flex-col gap-md rounded-card border border-edge bg-card px-xl py-md">
      <div className="flex flex-wrap items-end gap-xs">
        <div className="flex-1">
          <TextBox label="Tell the router" value={text} disabled={sending || action.busy} maxLength={ANSWER_CAP} onChange={setText} onEnter={send} />
        </div>
        <Button disabled={action.busy || sending || !ok} onClick={send}>
          Send
        </Button>
      </div>
      {messages.error === '' ? null : (
        <p role="alert" className="m-0 font-medium text-problem">
          {visible(messages.error)}
        </p>
      )}
      {messages.sending === null ? null : (
        <p role="status" className="m-0 text-ink">
          {visible(`Sending: ${messages.sending}…`)}
        </p>
      )}
      {shown.map((m) => {
        const reply = replies.get(m.id) ?? [];
        const notSent = messageUnsent(m);
        const refused = typeof m.refused === 'string';
        return (
          <div key={m.id} role="group" aria-label={`Message ${m.id}`} className="flex flex-col gap-half border-t border-line pt-half">
            <span className="text-ink">{visible(m.text)}</span>
            <span className="text-ui-sm text-ink-secondary">{visible(`You, at ${clockOf(m.at)}`)}</span>
            <p role="status" className={`m-0 font-medium ${notSent || refused ? 'text-problem' : 'text-ink'}`}>
              {visible(messageText(m, NO_ROUTER_MESSAGE))}
            </p>
            {notSent && m.line !== null ? (
              <div className="flex flex-wrap items-center gap-xs">
                <span className="break-all font-mono text-ui-sm text-ink">{visible(m.line)}</span>
                <Button disabled={action.busy} onClick={() => void action.run({ name: 'live.copy-message', args: { project, message: m.id } })}>
                  Copy
                </Button>
              </div>
            ) : null}
            {reply.length === 0 ? null : (
              <div aria-label={`The router's reply to ${m.id}`} className="border-l border-edge pl-md">
                {reply.map((r) => (
                  <div key={r.id} className={r.depth > 0 ? 'border-l border-edge pl-md' : ''}>
                    <LiveRow row={r} action={action} catchingUp={catchingUp} onUnit={onUnit} runs={runs} project={project} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {hidden > 0 || older ? (
        <div className="flex">
          <Button disabled={action.busy} onClick={() => setOlder((o) => !o)}>
            {older ? 'Show fewer' : `Show older (${hidden})`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
