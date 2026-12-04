import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partDesignProblems, retireProblems, screenDocProblems } from '../../design/docs.js';
import type { Red, Ctx } from '../../design/docs.js';
import { book, confirmButtonEntry, ctxFromBook, PART_DESIGN_FILE } from '../support/design-tree.ts';

type Mutate = (doc: any) => void;

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const screen = (): any => clone(book().examples.screenDesign);
const partDesign = (): any => clone(book().examples.partDesign);

function one(reds: Red[], check: string, text: string): void {
  assert.equal(reds.length, 1, `expected one red, got ${JSON.stringify(reds)}`);
  assert.equal(reds[0]?.check, check);
  assert.equal(reds[0]?.text, text);
}

test("the book's screen design example is green", () => {
  assert.deepEqual(screenDocProblems(screen(), ctxFromBook()), []);
});

test("the book's part design example is green", () => {
  assert.deepEqual(partDesignProblems(partDesign(), ctxFromBook()), []);
});

const screenCases: [string, Mutate, { exists: (path: string) => boolean } | null, string, string][] = [
  ['words dropped', (doc) => delete doc.words, null, 'doc-field', 'words is missing'],
  ['a field the format does not have', (doc) => { doc.colour = 'x'; }, null, 'doc-field', 'colour is not a field of a screen design doc'],
  ['a status outside the three', (doc) => { doc.status = 'done'; }, null, 'doc-field', 'status reads "done": draft, ready, built'],
  ['a given answer outside the three', (doc) => { doc.given[0].answer = 'maybe'; }, null, 'doc-given', 'given "worker rows" answers "maybe": used, unused or blocked'],
  ['a given row with no how', (doc) => { doc.given[0].how = ''; }, null, 'doc-given', 'given "worker rows" has no how'],
  ['a blocked input while blocked-on is none', (doc) => { doc.given[1].answer = 'blocked'; }, null, 'doc-given', 'given "stop action" is blocked but blocked-on is none'],
  ['an element using a part with no contract', (doc) => { doc.elements[0].part = 'Card'; }, null, 'doc-part', 'element "a worker" uses Card, which is not a part with a contract'],
  ['an element hand-drawn', (doc) => { doc.elements[0].part = 'hand-drawn'; }, null, 'doc-part', 'element "a worker" is hand-drawn: use a part or propose one'],
  ['an element proposing a part proposals does not list', (doc) => { doc.proposals = []; }, null, 'doc-proposal', 'element "Stop" proposes ConfirmButton, but proposals does not list it'],
  ['proposals listing a part no element proposes', (doc) => { doc.elements[1].part = 'Button'; }, null, 'doc-proposal', 'proposals lists ConfirmButton, but no element proposes it'],
  ['a proposed part with no part design', () => {}, null, 'doc-proposal', 'ConfirmButton is proposed but has no part design'],
  ['the long-value state dropped', (doc) => { doc.states = doc.states.filter((row: any) => row.state !== 'long value'); }, null, 'doc-states', 'states lacks "long value"'],
  ['keys dropped', (doc) => { doc.keys = []; }, null, 'doc-keys', 'element "Stop" is pressed (ConfirmButton takes onConfirm) but keys has no row for it'],
  ['a keys row naming no element', (doc) => { doc.keys.push({ action: 'Go', keys: 'Return' }); }, null, 'doc-keys', 'keys row "Go" names no element'],
  ['a never word', (doc) => { doc.words[1].word = 'task'; }, null, 'doc-words', 'word "task" is a never word: use "work unit"'],
  ['a word not in the table marked in-table', (doc) => { doc.words[1].word = 'Halt'; }, null, 'doc-words', 'word "Halt" is not in the words table: mark it proposed'],
  ['a colour not in the table', (doc) => { doc.colours[0].colour = 'teal'; }, null, 'doc-colour', 'colour "teal" is not in the colours table'],
  ['a rule unanswered', (doc) => { delete doc.rules['keyboard-parity']; }, null, 'doc-rules', 'rules lacks keyboard-parity'],
  ['a rule the book does not have', (doc) => { doc.rules['zero-accent'] = 'no accent'; }, null, 'doc-rules', 'rules answers zero-accent, which is not a rule of the book'],
  ['a built doc with an empty review', (doc) => { doc.review = []; }, null, 'doc-built', 'status is built but review is empty'],
  ['a built doc whose builds path is absent', () => {}, { exists: (path) => path === 'app/src/window/screens/Workers.tsx' }, 'doc-built', 'status is built but builds names app/src/window/ui/ConfirmButton.tsx, which does not exist'],
];

for (const [name, mutate, ctx, check, text] of screenCases) {
  test(`screen design: ${name} is one ${check} red`, () => {
    const doc = screen();
    mutate(doc);
    let context = ctxFromBook();
    if (name === 'a proposed part with no part design') context = ctxFromBook({ partDesigns: new Map() });
    if (ctx?.exists) context = { ...context, exists: ctx.exists };
    one(screenDocProblems(doc, context), check, text);
  });
}

const partCases: [string, Mutate, string, string][] = [
  ['drivers dropped', (doc) => { delete doc.drivers; }, 'pd-field', 'drivers is missing'],
  ['status dropped with no dropped-why', (doc) => { doc.status = 'dropped'; delete doc['dropped-why']; }, 'pd-dropped', 'status is dropped but dropped-why is empty'],
  ['dropped-why set while not dropped', (doc) => { doc['dropped-why'] = 'not needed'; }, 'pd-dropped', 'dropped-why is set but status is built'],
  ['the contract missing @states', (doc) => { doc.contract = doc.contract.replace(' @states idle · asking', ''); }, 'pd-contract', 'contract: ConfirmButton: @states is missing'],
  ['the contract naming another part', (doc) => { doc.contract = doc.contract.replace('ConfirmButton —', 'OtherButton —'); }, 'pd-contract', 'contract names OtherButton but the part design is ConfirmButton'],
  ['a tier the contract does not match', (doc) => { doc.tier.tier = 'T2'; }, 'pd-contract', 'contract @tier T1 differs from tier T2'],
  ['an avoid row with no instead', (doc) => { doc.avoid[0].instead = ''; }, 'pd-avoid', 'avoid "an act that can be undone" names no instead'],
  ['an avoid row sending to nothing', (doc) => { doc.avoid[0].instead = 'Ghost'; }, 'pd-avoid', 'avoid "an act that can be undone" sends to Ghost, which is neither a part nor proposed'],
  ['a for.design-doc not in docs/work', (doc) => { doc.for['design-doc'] = '2026-12-04-missing-design.json'; }, 'pd-doc', 'for.design-doc names 2026-12-04-missing-design.json, which is not in docs/work'],
];

for (const [name, mutate, check, text] of partCases) {
  test(`part design: ${name} is one ${check} red`, () => {
    const doc = partDesign();
    mutate(doc);
    one(partDesignProblems(doc, ctxFromBook()), check, text);
  });
}

test('part design: forks "none" is green', () => {
  const doc = partDesign();
  doc.forks = 'none';
  assert.deepEqual(partDesignProblems(doc, ctxFromBook()), []);
});

function retireContext(over: Partial<Ctx> = {}): Ctx {
  const base = ctxFromBook();
  const parts = new Map(base.parts);
  const button = confirmButtonEntry();
  if (button) parts.set('ConfirmButton', button);
  return { ...base, parts, ...over };
}

function retireDocs(keptDecision: string | null = 'DEC-97', keptFork: string | null = '@avoid of ConfirmButton'): { doc: any; designs: Map<string, { file: string; json: any }> } {
  const doc = screen();
  if (keptDecision === null) delete doc.decisions[0].kept;
  else doc.decisions[0].kept = keptDecision;
  const design = partDesign();
  if (keptFork === null) delete design.forks[0].kept;
  else design.forks[0].kept = keptFork;
  return { doc, designs: new Map([['ConfirmButton', { file: PART_DESIGN_FILE, json: design }]]) };
}

test('retire: every choice kept, the part built: nothing is red', () => {
  const { doc, designs } = retireDocs();
  assert.deepEqual(retireProblems(doc, designs, retireContext()), []);
});

test('retire: a decision with no kept is refused, naming it', () => {
  const { doc, designs } = retireDocs(null);
  one(retireProblems(doc, designs, retireContext()), 'retire-fork', 'decision "ask before stopping" has no kept: name the DEC, contract tag or rule it now lives in');
});

test('retire: a kept citing a DEC the index does not list is refused', () => {
  const { doc, designs } = retireDocs('DEC-999');
  one(retireProblems(doc, designs, retireContext()), 'retire-fork', 'kept "DEC-999" cites DEC-999, which decisions-index.yaml does not list');
});

test('retire: a kept citing nothing is refused', () => {
  const { doc, designs } = retireDocs('because');
  one(retireProblems(doc, designs, retireContext()), 'retire-fork', 'kept "because" cites no DEC, contract tag or rule slug');
});

test('retire: a proposed part with no complete contract is refused', () => {
  const { doc, designs } = retireDocs();
  const base = ctxFromBook();
  const parts = new Map(base.parts);
  one(retireProblems(doc, designs, { ...base, parts }), 'retire-unbuilt', 'ConfirmButton is proposed but not built: ui/ConfirmButton.tsx has no complete contract');
});

test('retire: a dropped part design with a reason and no part is fine', () => {
  const { doc, designs } = retireDocs();
  const design = designs.get('ConfirmButton');
  if (!design) throw new Error('no design');
  design.json.status = 'dropped';
  design.json['dropped-why'] = 'not needed';
  const base = ctxFromBook();
  const parts = new Map(base.parts);
  assert.deepEqual(retireProblems(doc, designs, { ...base, parts }), []);
});

test('retire: a design not built is refused', () => {
  const { doc, designs } = retireDocs();
  doc.status = 'ready';
  one(retireProblems(doc, designs, retireContext()), 'retire-status', 'status is ready: a design retires only when built');
});
