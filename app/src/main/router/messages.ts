// The owner's messages (E-APPTALK.W2, backlog A28): what he sent the router from Items. Since E-APPHIST.W2 every
// one is kept in the project's record (history/record.ts, <app folder>/router/<key>/app.db), with no cap; Items
// shows the last 50. Only the main part writes it. The next id is m<the highest kept number + 1>, and above any
// reply item reply-m<n> the store still holds (review round 1, I1), so an id is never given twice. messages.jsonl,
// the file before it, is never read again (the owner's ruling of 2026-12-02: nothing is imported).

import type { OwnerMessage } from '../../shared/contract.ts';
import { replyAnswers } from '../../shared/live.ts';
import { MESSAGES_SHOWN, recordAt } from '../history/record.ts';

/** How many messages Items shows (the W2 plan, open point 2): the record keeps them all. */
export const MESSAGES_KEPT = MESSAGES_SHOWN;

const numberOf = (id: string): number => Number(id.slice(1));

/** The next id: m<the highest kept number, or `floor` (the highest reply the store holds), + 1>; m1 when neither. */
export function nextMessageId(list: readonly OwnerMessage[], floor = 0): string {
  const top = list.reduce((n, m) => Math.max(n, numberOf(m.id)), floor);
  return `m${top + 1}`;
}

/** The last MESSAGES_KEPT messages. */
export function keepLast(list: readonly OwnerMessage[]): OwnerMessage[] {
  return list.slice(-MESSAGES_KEPT);
}

/** One project's messages, in its router folder's record. Each call opens the record once (kept open); a record that cannot be opened throws RecordError. */
export class MessageStore {
  readonly #folder: string;
  constructor(folder: string) {
    this.#folder = folder;
  }

  /** The last MESSAGES_KEPT messages, oldest first. */
  list(): OwnerMessage[] {
    return recordAt(this.#folder).messages(MESSAGES_KEPT);
  }

  /** Keep a new message with the next id (above `floor`, the highest reply the store holds), not yet sent. */
  async add(text: string, at: string, floor = 0): Promise<OwnerMessage> {
    return recordAt(this.#folder).addMessage(text, at, floor);
  }

  /** Change the kept message `id` by `patch`; null when none is kept. */
  async update(id: string, patch: Partial<Pick<OwnerMessage, 'sent' | 'why' | 'line' | 'answered' | 'inbox' | 'read' | 'refused'>>): Promise<OwnerMessage | null> {
    return recordAt(this.#folder).updateMessage(id, patch);
  }

  /**
   * Mark answered each message whose reply the store holds now ({id: at}), only a reply put at or after the
   * message (replyAnswers: an older reply-<id> answered another message of that id); the shown list as it then stands.
   * The shown messages are asked; so is each message `beyond` names (a map's keys, or the ids the store's reply items
   * answer), however old: one past the newest 50 is marked too (review round 1, I1), looked up by its id.
   */
  async answer(replies: ReadonlyMap<string, string> | ((id: string) => string | null), beyond: Iterable<string> = typeof replies === 'function' ? [] : replies.keys()): Promise<OwnerMessage[]> {
    // Epic review round 1 (nit): a function is asked per shown message, so a caller lists nothing first.
    const replyOf = typeof replies === 'function' ? replies : (id: string) => replies.get(id) ?? null;
    const record = recordAt(this.#folder);
    const shown = record.messages(MESSAGES_KEPT);
    const shownIds = new Set(shown.map((m) => m.id));
    for (const id of new Set(beyond)) {
      if (shownIds.has(id)) continue;
      const m = record.message(id);
      if (m === null || m.answered !== null) continue;
      const at = replyOf(id);
      if (at !== null && replyAnswers(m.at, at)) record.updateMessage(id, { answered: at });
    }
    return shown.map((m) => {
      const at = m.answered === null ? replyOf(m.id) : null;
      if (m.answered !== null || at === null || !replyAnswers(m.at, at)) return m;
      return record.updateMessage(m.id, { answered: at }) ?? { ...m, answered: at };
    });
  }
}
