// The item rules (docs/local-app.html 'The hand-off'; E-APPLIST.W6): which items the view's facts make,
// from the open branches the reader lists (GitFacts.open, one rule in reader/git.ts),
// their group, their words, and when each leaves. Pure: no import but the contract's types, so the main
// part draws the list with it on every read and the window's fixtures draw theirs the same way. Branch
// names are read by one grammar (names.ts); a branch whose name carries no keel id is listed with no Open.
//
// A result enters on a PASS or WAIVED review note on an open work unit's (or epic's) tip with no sign-off
// note, turns to merge on the sign-off note, and leaves when its target holds the tip; a failed or
// unreadable review is its worker's. A plan to read, a question, a worker waiting and work in motion come
// only from the router, and only while it is heard. Main not pushed while main is ahead of a live
// upstream. A task while its tip is outside its open work unit and no busy worker is on its branch (the
// owner's answer 2a of 2026-11-22). A sent mark moves a plan or a question to Sent; ids carry a version
// (a tip, or a short hash of what the router said), so a moved tip or a new question is a new item.

import { ITEM_ID_SOURCE, SLOT_CAP, type GitFacts, type Item, type ItemCounts, type ItemGroup, type ItemKind, type Review, type RouterView } from './contract.ts';
import { epicOfBranch, epicOfUnit, epicOfWu, routerKey, unitOfTask, wuOfBranch, WU_ID } from './names.ts';
import { SESSION, shortSession } from './workers.ts';

export { epicOfBranch, wuOfBranch };

export interface ItemInput {
  git: GitFacts | null;
  router: RouterView;
  /** The ids the owner marked sent, for this project. */
  sent: ReadonlySet<string>;
}

const ITEM_ID = new RegExp(ITEM_ID_SOURCE);
const SUBJECT = /^[A-Za-z0-9._-]{1,41}$/;
const HEX = /^[0-9a-f]{7,}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * One POSIX shell word meaning exactly `s`, for a line the owner pastes (review round 1, items.ts:167):
 * a plain name as it is, anything else in single quotes, a quote inside as '\''.
 */
export function shQuote(s: string): string {
  return /^[A-Za-z0-9._/@%+=:,-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}

/** FNV-1a over the string's UTF-16 units, as 8 hex digits: an id's short hash, not a secret. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** kind/subject@version: a subject that is not a plain name, or too long, becomes its short hash; a version that is not hex too. */
export function itemId(kind: ItemKind, subject: string, version: string): string {
  const v = HEX.test(version) ? version.slice(0, 12) : shortHash(version);
  const plainId = SUBJECT.test(subject) ? `${kind}/${subject}@${v}` : null;
  const id = plainId !== null && plainId.length <= SLOT_CAP && ITEM_ID.test(plainId) ? plainId : `${kind}/${shortHash(subject)}@${v}`;
  return id;
}

const GROUPS: readonly ItemGroup[] = ['yours', 'not-yours', 'sent'];
/** Within a group, the order of the kinds: one rank for each of the contract's ITEM_KINDS, none missing (epic review round 1, items.ts:61). */
export const KIND_ORDER: Readonly<Record<ItemKind, number>> = Object.freeze({ result: 0, 'epic-result': 1, question: 2, plan: 3, worker: 4, task: 5, push: 6, motion: 7 } satisfies Record<ItemKind, number>);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' && !CONTROL.test(v) ? v : null);
const iso = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

function item(over: Partial<Item> & Pick<Item, 'id' | 'kind' | 'title' | 'why'>): Item {
  return { group: 'yours', wu: null, epic: null, branch: null, tip: null, since: null, open: 'none', markable: false, worker: null, line: null, text: [], ...over };
}

/** The counts a list holds. */
export function countsOf(items: readonly Item[]): ItemCounts {
  const n = (g: ItemGroup) => items.filter((i) => i.group === g).length;
  return { yours: n('yours'), notYours: n('not-yours'), sent: n('sent') };
}

/** The router's workers: name, and its value when it is an object. */
function workers(values: Record<string, unknown>): Array<[string, Record<string, unknown>]> {
  return Object.entries(values)
    .flatMap(([k, v]): Array<[string, Record<string, unknown>]> => {
      const key = routerKey(k);
      return key?.kind === 'worker' && isObject(v) ? [[key.name, v]] : [];
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** A result's titles by its state: the list draws them and the run path reads them (epic review round 1 nit, run.ts:176: one source, never two copies of display words). */
export const RESULT_TITLE = Object.freeze({ sign: 'Result to sign', epicSign: 'Epic result to sign', merge: 'Result to merge', epicMerge: 'Epic result to merge', failed: 'Review failed' } as const);

/**
 * A result item's id, the one rule for the list and for a sign-off's unit (E-APPBUILD.W9): a work unit's id carries
 * its branch (two branches of one unit may share a tip); an epic's branch is its id.
 */
export function resultItemId(branch: string, tip: string, isEpic: boolean): string {
  const wu = isEpic ? null : wuOfBranch(branch);
  const subject = isEpic ? (epicOfBranch(branch) ?? branch) : wu === null ? branch : `${wu}-${shortHash(branch)}`;
  return itemId(isEpic ? 'epic-result' : 'result', subject, tip);
}

function resultItems(git: GitFacts, epics: Set<string>, units: Set<string>, workerOn: (branch: string) => string | null): Item[] {
  const out: Item[] = [];
  for (const b of git.branches) {
    const isEpic = epics.has(b.name);
    if (!isEpic && !units.has(b.name)) continue;
    if (!git.notes.cr.includes(b.tip)) continue;
    const review: Review | undefined = git.reviews[b.tip];
    const kind: ItemKind = isEpic ? 'epic-result' : 'result';
    const wu = isEpic ? null : wuOfBranch(b.name);
    const epic = isEpic ? epicOfBranch(b.name) : epicOfBranch(epicOfUnit(b.name));
    // Open finds the page by the id the name carries (review round 2, items.ts:103): with none, no Open, and why.
    const unnamed = isEpic ? epic === null : wu === null;
    const noPage = isEpic
      ? ' Its branch name carries no epic id (epic/E-<CODE>), so Keel cannot find its result page: open it from its folder.'
      : ' Its branch name carries no work unit number (wu/<epic>/w<n>-...), so Keel cannot find its result page: open it from its folder.';
    const opens = (open: 'page' | 'archive') => (unnamed ? 'none' : open);
    const suffix = unnamed ? noPage : '';
    const target = isEpic ? 'main' : epicOfUnit(b.name);
    const base = { id: resultItemId(b.name, b.tip, isEpic), kind, wu, epic, branch: b.name, tip: b.tip.slice(0, 7), since: git.times[b.tip] ?? null };
    if (review === undefined || review.verdict === null) {
      out.push(item({ ...base, group: 'not-yours', title: 'Review note unreadable', why: 'Keel cannot read the review note on this tip.', worker: workerOn(b.name) }));
    } else if (review.verdict === 'FAIL') {
      out.push(item({ ...base, group: 'not-yours', title: RESULT_TITLE.failed, why: `${plural(review.blockers, 'blocker')} and ${plural(review.importants, 'important')} open: its worker fixes them.`, worker: workerOn(b.name) }));
    } else if (git.notes.mr.includes(b.tip)) {
      out.push(item({ ...base, title: isEpic ? RESULT_TITLE.epicMerge : RESULT_TITLE.merge, why: `Signed. The merge into ${target} is yours, in your terminal.${suffix}`, open: opens(isEpic ? 'archive' : 'page'), line: `git merge --no-ff --no-edit ${shQuote(b.name)}` }));
    } else {
      const why = review.verdict === 'PASS' ? 'The review passed. Your sign-off is missing.' : `The review was waived with ${plural(review.blockers, 'blocker')} and ${plural(review.importants, 'important')} open. Your sign-off is missing.`;
      out.push(item({ ...base, title: isEpic ? RESULT_TITLE.epicSign : RESULT_TITLE.sign, why: `${why}${suffix}`, open: opens(isEpic ? 'archive' : 'page') }));
    }
  }
  return out;
}

const MOTION: Record<string, { title: string; why: string }> = {
  'plan in work': { title: 'Plan being written', why: 'Its worker writes the plan.' },
  building: { title: 'Building', why: 'Its worker builds it.' },
  'in review': { title: 'In review', why: 'A reviewer reads it.' },
};

/** The list the facts make, ordered yours, not yours, sent; then by kind; then by id. */
export function itemsOf(input: ItemInput): Item[] {
  const { git, router, sent } = input;
  const out: Item[] = [];
  const heard = router.run !== null && router.heard;
  const values = heard ? router.values : {};
  const ws = workers(values);
  const workerOn = (branch: string): string | null => ws.find(([, v]) => v.branch === branch)?.[0] ?? null;
  // A work unit's branch: an open one the reader lists, by keel's naming.
  const branchOf = (wu: string): { name: string; tip: string } | null => {
    const units = new Set(git?.open.units ?? []);
    const found = (git?.branches ?? []).filter((b) => units.has(b.name) && wuOfBranch(b.name) === wu).sort((a, b) => (a.name < b.name ? -1 : 1))[0];
    return found === undefined ? null : found;
  };

  if (git !== null) {
    // The reader's open sets (reader/git.ts openSets): the one rule for what is open.
    const epics = new Set(git.open.epics);
    const units = new Set(git.open.units);
    const tasks = new Set(git.open.tasks);
    out.push(...resultItems(git, epics, units, workerOn));

    const main = git.branches.find((b) => b.name === 'main');
    if (main !== undefined && main.upstream !== null && !main.gone && main.ahead > 0) {
      // The remote as git has it (review round 2, items.ts:153): a local upstream (.) or none gives no line.
      // A leading '-' would read as an option to git push (review round 3, items.ts:155): no line for it.
      const remote = typeof main.remote === 'string' && main.remote !== '' && !main.remote.startsWith('-') ? main.remote : null;
      const local = remote === '.';
      const why = local ? `main is ${plural(main.ahead, 'commit')} ahead of ${main.upstream}, a local branch: nothing to push from here.` : `main is ${plural(main.ahead, 'commit')} ahead of ${main.upstream}.`;
      out.push(item({ id: itemId('push', 'main', main.tip), kind: 'push', title: 'Main not pushed', branch: 'main', tip: main.tip.slice(0, 7), since: git.times[main.tip] ?? null, why, line: remote === null || local ? null : `git push ${shQuote(remote)} main` }));
    }

    for (const b of git.branches) {
      if (!tasks.has(b.name)) continue;
      const unit = unitOfTask(b.name);
      if (heard && ws.some(([, v]) => v.branch === b.name && v.state === 'busy')) continue;
      const first = heard ? 'No worker is busy on it.' : 'The router is not heard, so a worker may still be on it.';
      const wu = wuOfBranch(unit);
      out.push(item({ id: itemId('task', b.name, b.tip), kind: 'task', title: 'Task into its work unit', wu, epic: wu === null ? null : epicOfWu(wu), branch: b.name, tip: b.tip.slice(0, 7), since: git.times[b.tip] ?? null, why: `${first} The merge into ${unit} is yours, in its folder.`, line: `git merge --no-ff ${shQuote(b.name)}` }));
    }
  }

  if (heard) {
    const resultWus = new Set(out.filter((i) => i.kind === 'result').map((i) => i.wu));
    for (const [key, value] of Object.entries(values)) {
      const parsed = routerKey(key);
      if (parsed?.kind === 'stage' && isObject(value) && typeof value.stage === 'string') {
        const wu = parsed.wu;
        const epic = epicOfWu(wu);
        const branch = branchOf(wu);
        const tip = typeof value.tip === 'string' && /^[0-9a-f]{7,40}$/.test(value.tip) ? value.tip : null;
        if (value.stage === 'plan to read') {
          // The backstop: the branch moved past the plan's tip.
          if (branch !== null && tip !== null && !branch.tip.startsWith(tip)) continue;
          const since = branch !== null && tip !== null ? (git?.times[branch.tip] ?? null) : null;
          // Open needs the tip and an open branch at it here (review round 2, items.ts:180); else a true reason.
          const planWhy =
            tip === null
              ? 'The router waits for your word on the plan. It named no tip, so there is no page to open: ask it for the plan.'
              : branch === null
                ? `The router waits for your word on the plan. No open branch of ${wu} is here, so there is no page to open: ask it for the plan.`
                : 'The router waits for your word on the plan.';
          out.push(item({ id: itemId('plan', wu, tip ?? `${router.run as string}\n${JSON.stringify(value)}`), kind: 'plan', title: 'Plan to read', wu, epic, branch: branch?.name ?? null, tip: tip === null ? null : tip.slice(0, 7), since, why: planWhy, open: tip === null || branch === null ? 'none' : 'page', markable: true }));
        } else if (Object.hasOwn(MOTION, value.stage) && !resultWus.has(wu)) {
          const words = MOTION[value.stage] as { title: string; why: string };
          out.push(item({ id: itemId('motion', wu, `${router.run as string}\n${JSON.stringify(value)}`), kind: 'motion', group: 'not-yours', ...words, wu, epic, branch: branch?.name ?? null, tip: branch === null ? null : branch.tip.slice(0, 7), since: branch === null ? null : (git?.times[branch.tip] ?? null), worker: branch === null ? null : workerOn(branch.name) }));
        }
        continue;
      }
      if (parsed?.kind === 'question' && isObject(value)) {
        const headline = text(value.headline);
        if (headline === null) continue;
        const lines = Array.isArray(value.lines) ? value.lines.filter((l): l is string => typeof l === 'string' && l !== '') : [];
        const wu = typeof value.wu === 'string' && WU_ID.test(value.wu) ? value.wu : null;
        out.push(item({ id: itemId('question', parsed.name, `${router.run as string}\n${JSON.stringify(value)}`), kind: 'question', title: 'Question from the router', wu, epic: wu === null ? null : epicOfWu(wu), why: headline, open: lines.length > 0 ? 'text' : 'none', markable: true, text: lines }));
      }
    }
    for (const [name, v] of ws) {
      const waiting = text(v.waiting);
      if (waiting === null) continue;
      const branch = typeof v.branch === 'string' && v.branch.length <= 200 && !CONTROL.test(v.branch) && v.branch !== '' ? v.branch : null;
      // E-APPRUN.W1: the line types the short id claude attach takes; the id keeps the stored session, as before.
      const session = typeof v.session === 'string' && SESSION.test(v.session) ? v.session : null;
      const short = shortSession(session);
      const wu = branch === null ? null : wuOfBranch(branch);
      out.push(item({ id: itemId('worker', name, `${name}\n${waiting}\n${session ?? ''}`), kind: 'worker', title: 'Worker waits on you', wu, epic: wu === null ? null : epicOfWu(wu), branch, since: iso(v.active), why: `Waits on ${waiting.replace(/[.\s]+$/, '')}: answer it in its session.`, worker: name, line: short === null ? null : `claude attach ${shQuote(short)}` }));
    }
  }

  for (const i of out) {
    if (!i.markable || !sent.has(i.id)) continue;
    i.group = 'sent';
    i.why = i.kind === 'plan' ? 'You marked it sent: it leaves when the router moves the stage on.' : 'You marked it sent: it leaves when the router removes the question.';
  }
  return out.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
