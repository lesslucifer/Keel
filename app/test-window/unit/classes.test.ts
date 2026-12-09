// The lint rule's helpers, ported from Trawler's ui/eslint-rules/classes.js (logic only) with Keel's
// additions: the dark: variant and any variant the closed config lacks are refused, a '+' that
// builds a class is reported, and a cx()/clsx() call's arguments are read as classes.
import { expect, test } from 'vitest';
import { parseSource } from '../support/parse.ts';
import { arbitraryValue, classify, closedContext, collectClasses, emittableClasses, stripVariants, variantsOf } from '../../eslint-rules/classes.js';

/** The classes found in `code`, sorted (a partial one marked ~). */
const classes = (code: string) => collectClasses(parseSource(code)).map((f: { cls: string; partial: boolean }) => (f.partial ? `~${f.cls}` : f.cls)).sort();

test('stripVariants keeps the utility after the last top-level colon and drops the important mark', () => {
  expect(stripVariants('p-2')).toBe('p-2');
  expect(stripVariants('hover:disabled:bg-accent')).toBe('bg-accent');
  expect(stripVariants('!p-2')).toBe('p-2');
  expect(stripVariants('[&:hover]:p-2')).toBe('p-2');
  expect(stripVariants('p-[a:b]')).toBe('p-[a:b]');
});

test('variantsOf lists the variants before the utility, an arbitrary one whole', () => {
  expect(variantsOf('p-2')).toEqual([]);
  expect(variantsOf('hover:disabled:bg-accent')).toEqual(['hover', 'disabled']);
  expect(variantsOf('[&:hover]:p-2')).toEqual(['[&:hover]']);
});

test('arbitraryValue finds the bracketed value in the utility, not in a variant', () => {
  expect(arbitraryValue('p-[13px]')).toBe('13px');
  expect(arbitraryValue('hover:bg-[#fff]')).toBe('#fff');
  expect(arbitraryValue('p-2')).toBeNull();
});

test('classify: Keel\'s tokens and structural utilities are legal', () => {
  for (const cls of ['p-xs', 'px-md', 'gap-sm', 'bg-canvas', 'bg-card', 'text-ink', 'text-ink-secondary', 'text-body', 'font-ui', 'font-serif', 'text-section', 'rounded-pill', 'rounded-card', 'border-edge', 'bg-set', 'text-on-missing', 'text-problem', 'border-t', 'border-line', 'h-control', 'max-w-column', 'font-mono', 'flex', 'items-center', 'break-all', 'uppercase', 'hover:bg-ink/hover', 'disabled:opacity-disabled', 'focus-visible:outline']) {
    expect(classify(cls), cls).toEqual({ legal: true });
  }
});

test('classify: an off-list class from a closed scale or from Tailwind\'s default is refused as off-list', () => {
  for (const cls of ['text-sm', 'bg-red-500', 'p-5', 'p-2', 'rounded-2xl', 'font-bold', 'font-semibold', 'leading-7', 'border-2', 'opacity-40', 'z-10', 'duration-150', 'shadow-lg', 'text-blue', 'text-ok', 'bg-surface', 'bg-gradient-to-r', 'from-primary', 'eyebrow', 'text-eyebrow', 'bg-tint']) {
    expect(classify(cls), cls).toMatchObject({ legal: false, kind: 'offlist' });
  }
});

test('classify: an arbitrary value is refused as arbitrary, with its value', () => {
  expect(classify('p-[13px]')).toEqual({ legal: false, kind: 'arbitrary', value: '13px' });
  expect(classify('bg-[#ff0000]')).toMatchObject({ legal: false, kind: 'arbitrary', value: '#ff0000' });
});

test('classify: a modifier step not on its owner\'s scale is refused as modifier, naming the steps', () => {
  const modifier = classify('bg-ink/40');
  expect(modifier).toMatchObject({ legal: false, kind: 'modifier', value: '40', owner: 'bg-ink' });
  expect(modifier.legal === false && modifier.kind === 'modifier' ? modifier.steps : []).toEqual(expect.arrayContaining(['disabled', 'hover', '50']));
});

test('classify: the dark: variant is refused anywhere in the variant chain, even on a legal utility', () => {
  expect(classify('dark:bg-canvas')).toMatchObject({ legal: false, kind: 'dark' });
  expect(classify('hover:dark:text-ink')).toMatchObject({ legal: false, kind: 'dark' });
});

test('classify: a variant the closed config does not have (a breakpoint, an arbitrary one) is refused as variant', () => {
  expect(classify('md:p-2')).toMatchObject({ legal: false, kind: 'variant', value: 'md' });
  expect(classify('[&>*]:p-2')).toMatchObject({ legal: false, kind: 'variant', value: '[&>*]' });
});

test('the closed context empties every scale Keel does not declare: only Keel\'s z step, no duration or shadow class is emittable', () => {
  const list: string[] = emittableClasses;
  expect(list).toContain('p-xs');
  expect(list).toContain('z-popup');
  expect(list.some((c) => /^(duration|delay|blur|scale|rotate)-/.test(c))).toBe(false);
  expect(list).not.toContain('z-10');
  expect(list).not.toContain('z-50');
  for (const cls of ['shadow', 'shadow-lg', 'shadow-md']) expect(list).not.toContain(cls);
  expect(closedContext({ spacing: {} }).getClassList()).not.toContain('p-xs');
});

test('collectClasses reads className strings, ternaries and logical branches, never the test', () => {
  expect(classes(`const A = ({ on }) => <i className={on === 'yes' ? 'p-2 flex' : 'p-4'} />;`)).toEqual(['flex', 'p-2', 'p-4']);
  expect(classes(`const A = ({ on }) => <i className={on && 'text-ok'} aria-label="p-9" />;`)).toEqual(['text-ok']);
});

test('collectClasses follows a name to its declaration, a lookup table\'s values and never its keys', () => {
  expect(classes(`const TONE = { 'p-9': 'text-ok', fail: 'text-fail' };\nconst A = ({ t }) => <i className={TONE[t]} />;`)).toEqual(['text-fail', 'text-ok']);
  expect(classes(`const base = 'flex gap-2';\nconst A = () => <i className={base} />;`)).toEqual(['flex', 'gap-2']);
});

test('collectClasses reads a cx() or clsx() call\'s strings and object keys as classes', () => {
  expect(classes(`const A = ({ on }) => <i className={cx('flex', on && 'p-2', { 'text-ok': on })} />;`)).toEqual(['flex', 'p-2', 'text-ok']);
  expect(classes(`const A = ({ on }) => <i className={clsx('gap-2')} />;`)).toEqual(['gap-2']);
});

test('collectClasses reads a template literal\'s whole classes and marks a class cut by an interpolation as partial', () => {
  expect(classes('const A = ({ on }) => <i className={`flex ${on ? "p-2" : ""} gap-2`} />;')).toEqual(['flex', 'gap-2', 'p-2']);
  expect(classes('const A = ({ n }) => <i className={`p-${n}`} />;')).toEqual(['~p-']);
});

test('collectClasses reports a class built with + as partial, whole, once', () => {
  expect(classes(`const A = ({ n }) => <i className={'p-' + n} />;`)).toEqual([`~'p-' + n`]);
  expect(classes(`const cls = 'bg-' + 'accent';\nconst A = () => <i className={cls} />;`)).toEqual([`~'bg-' + 'accent'`]);
});

test('collectClasses reads a table through as const, satisfies, as T and the non-null !, never the type itself', () => {
  expect(classes(`const T = { a: 'p-xs' } as const;\nconst A = ({ k }) => <i className={T[k]} />;`)).toEqual(['p-xs']);
  expect(classes(`const T = { a: 'p-sm' } satisfies Record<string, 'x-type'>;\nconst A = ({ k }) => <i className={T[k]} />;`)).toEqual(['p-sm']);
  expect(classes(`const T = { a: 'p-md' } as Record<string, 'x-type'>;\nconst A = ({ k }) => <i className={T[k]} />;`)).toEqual(['p-md']);
  expect(classes(`const T: Record<string, string | undefined> = { a: 'p-lg' };\nconst A = ({ k }) => <i className={T[k]!} />;`)).toEqual(['p-lg']);
  expect(classes(`const A = ({ on }) => <i className={(on ? 'p-xl' : 'p-xxl') as string} />;`)).toEqual(['p-xl', 'p-xxl']);
});

test('collectClasses reads through an old-style <T> type assertion in a .ts file', () => {
  const found = collectClasses(parseSource(`const T = <Record<string, string>>{ a: 'p-huge' };\nexport const el = { className: T.a };`, false)).map((f: { cls: string }) => f.cls);
  expect(found).toContain('p-huge');
});

/** Every finding in `code` as kind:cls (whole, partial or unread), sorted. */
const findings = (code: string) =>
  collectClasses(parseSource(code))
    .map((f: { cls: string; partial: boolean; unread?: boolean; style?: boolean }) => `${f.style ? 'style' : f.unread ? 'unread' : f.partial ? 'partial' : 'whole'}:${f.cls}`)
    .sort();

test('collectClasses seeds from class=, className= and any prop ending in ClassName', () => {
  expect(classes(`const A = () => <B class="p-xs" innerClassName="p-sm" labelClassName={'p-md'} title="p-9" />;`)).toEqual(['p-md', 'p-sm', 'p-xs']);
});

test('collectClasses seeds from a className key in any object literal: a spread object, createElement\'s props', () => {
  expect(classes(`const A = () => <i {...{ className: 'p-xs', title: 'p-9' }} />;`)).toEqual(['p-xs']);
  expect(classes(`const A = () => createElement('i', { className: 'p-sm', 'innerClassName': 'p-md' });`)).toEqual(['p-md', 'p-sm']);
});

test('collectClasses reports a spread it cannot read as unread, whole', () => {
  expect(findings(`const A = (props) => <i {...props} />;`)).toEqual(['unread:{...props}']);
});

test('collectClasses reports an unknown call reaching a class as unread: tw(), a method on a value', () => {
  expect(findings(`const A = () => <i className={tw('p-[3px] text-sm')} />;`)).toEqual(["unread:tw('p-[3px] text-sm')"]);
  expect(findings(`const x = 'p-xs';\nconst A = () => <i className={x.trim()} />;`)).toEqual(['unread:x.trim()']);
});

test('collectClasses reads a local function\'s strings and an array literal\'s join, and reports neither as unread', () => {
  expect(findings(`function pick(on) { return on ? 'p-xs' : 'p-sm'; }\nconst A = () => <i className={pick(true)} />;`)).toEqual(['whole:p-sm', 'whole:p-xs']);
  expect(findings(`const A = () => <i className={['p-xs', 'p-sm'].join(' ')} />;`)).toEqual(['whole:p-sm', 'whole:p-xs']);
});

test('collectClasses reports an imported name or a parameter reaching a class as unread, whole', () => {
  expect(findings(`import { LOOK } from './look.ts';\nconst A = () => <i className={LOOK.bad} />;`)).toEqual(['unread:LOOK.bad']);
  expect(findings(`const A = ({ cls }) => <i className={cls} />;`)).toEqual(['unread:cls']);
  expect(findings(`const A = (props) => <i className={props.className} />;`)).toEqual(['unread:props.className']);
  expect(findings(`const A = ({ on }) => <i className={on ? 'p-xs' : undefined} />;`)).toEqual(['whole:p-xs']);
});

test('collectClasses reads every value a reassigned binding takes', () => {
  expect(classes(`let m = 'flex';\nm = 'p-xs';\nconst A = () => <i className={m} />;`)).toEqual(['flex', 'p-xs']);
});

test('the scales Tailwind derives from spacing are closed too: no default fraction, keyword or spacing step leaks through them', () => {
  for (const cls of ['w-1/3', 'w-xs', 'h-screen', 'min-h-screen', 'size-full', 'inset-1/2', '-top-full', 'top-xs', 'inset-xs', 'translate-x-1/2', 'basis-1/2', 'mt-xs', 'space-x-xs', 'scroll-m-xs', 'indent-xs']) {
    expect(classify(cls), cls).toMatchObject({ legal: false, kind: 'offlist' });
  }
});

test('the members the window draws from those scales stay legal', () => {
  for (const cls of ['w-full', 'min-w-0', 'min-h-full', 'mx-auto', 'm-0', 'h-control', 'h-badge', 'p-xs', 'px-xxl', 'pt-xs', 'pl-xl', 'gap-sm', 'gap-half', 'inset-0', 'min-w-middle', 'min-h-0', 'w-grip', 'border-thick', 'cursor-col-resize', 'cursor-row-resize', 'cursor-grabbing', 'w-dot', 'h-xs']) expect(classify(cls), cls).toEqual({ legal: true });
});

// ---- Review round 2: honest code is not refused ----

test('a helper is read by what it returns, never its whole body: a throw, a text constant, an exhaustive switch', () => {
  expect(findings(`function toneOf(k) {\n  if (k === 'x') throw new Error('bad tone');\n  const note = 'Remove from the list';\n  return k === 'a' ? 'text-ink' : 'text-ink-secondary';\n}\nconst A = ({ k }) => <i className={toneOf(k)} />;`)).toEqual(['whole:text-ink', 'whole:text-ink-secondary']);
  expect(findings(`const toneOf = (k) => {\n  switch (k) {\n    case 'a': return 'text-ink';\n    case 'b': return 'text-ink-secondary';\n    default: { const never = k; throw new Error(String(never)); }\n  }\n};\nconst A = ({ k }) => <i className={toneOf(k)} />;`)).toEqual(['whole:text-ink', 'whole:text-ink-secondary']);
});

test('the group and peer markers are legal wherever their variants are', () => {
  for (const cls of ['group', 'peer', 'group/item', 'peer/field', 'group-hover:text-ink', 'peer-checked:bg-primary']) expect(classify(cls), cls).toEqual({ legal: true });
  expect(classify('group/[x]')).toMatchObject({ legal: false });
});

test('names resolve by scope: a same-named variable elsewhere is neither read nor reported', () => {
  expect(findings(`const look = 'flex';\nfunction f(look) { return look; }\nconst A = () => <i className={look} />;`)).toEqual(['whole:flex']);
  expect(findings(`function A() { const look = 'p-xs'; return <i className={look} />; }\nfunction B() { const look = 'Looks fine to me'; return <p>{look}</p>; }`)).toEqual(['whole:p-xs']);
});

// ---- Review round 2: what the AST can see, it reports ----

test('a shadowing destructured local, a for-of variable and a catch parameter are unread, not the outer name', () => {
  expect(findings(`const cls = 'flex';\nconst A = () => { const { cls } = useLook(); return <i className={cls} />; };`)).toEqual(['unread:cls']);
  expect(findings(`const c = 'flex';\nconst A = () => { for (const c of LIST) return <i className={c} />; };`)).toEqual(['unread:c']);
  expect(findings(`const e = 'flex';\nconst A = () => { try { x(); } catch (e) { return <i className={e} />; } };`)).toEqual(['unread:e']);
});

test('interpolations side by side are pieces, each reported; a whole class beside them is read', () => {
  expect(findings('const A = ({ a, b }) => <i className={`${a}${b}`} />;')).toEqual(['partial:a', 'partial:b']);
  expect(findings("import { PAD } from './pad.ts';\nconst A = ({ b }) => <i className={`${PAD}${b} flex`} />;")).toEqual(['partial:PAD', 'partial:b', 'whole:flex']);
  expect(findings("const A = () => <i className={`${'p-'}${'[13px]'}`} />;")).toEqual(["partial:'[13px]'", "partial:'p-'"]);
});

test('a + of any two values is a class built from pieces, reported whole', () => {
  expect(findings(`const WHOLE = 'p-xs';\nconst A = ({ MORE }) => <i className={WHOLE + MORE} />;`)).toEqual(['partial:WHOLE + MORE']);
});

test('a cx object: identifier keys are classes, a computed key is read as a value, a spread is unread', () => {
  expect(findings('const A = ({ on, n }) => <i className={cx({ transition: on, [`p-${n}`]: on, ...EXTRA })} />;')).toEqual(['partial:p-', 'unread:...EXTRA', 'whole:transition']);
});

test('a table or array written after its declaration is unread: a member write, push, Object.assign', () => {
  expect(findings(`const LOOK = { a: 'p-xs' };\nLOOK.a = 'p-sm';\nconst A = ({ k }) => <i className={LOOK[k]} />;`)).toEqual(['unread:LOOK[k]']);
  expect(findings(`const LOOK = { a: 'p-xs' };\nLOOK['b'] = 'p-sm';\nconst A = ({ k }) => <i className={LOOK[k]} />;`)).toEqual(['unread:LOOK[k]']);
  expect(findings(`const parts = ['flex'];\nparts.push('p-sm');\nconst A = () => <i className={parts.join(' ')} />;`)).toEqual(['unread:parts']);
  expect(findings(`const o = {};\nObject.assign(o, { k: 'p-sm' });\nconst A = () => <i className={o.k} />;`)).toEqual(['unread:o.k']);
  expect(findings(`const T = { a: 'p-xs' };\nconst keys = Object.keys(T);\nconst A = ({ k }) => <i className={T[k]} />;`)).toEqual(['whole:p-xs']);
});

test('a this. chain reaching a class is unread', () => {
  expect(findings(`class B { look = 'p-xs'; render() { return <i className={this.look} />; } }`)).toEqual(['unread:this.look']);
  expect(findings(`class B { render() { return <i className={this.props.className} />; } }`)).toEqual(['unread:this.props.className']);
});

test('props passed by reference are unread; a style in a props object is reported as a style', () => {
  expect(findings(`const A = (p) => createElement('div', p);`)).toEqual(['unread:p']);
  expect(findings(`const A = (el, p) => cloneElement(el, p);`)).toEqual(['unread:p']);
  expect(findings(`const A = (p) => <div {...{ ...p }} />;`)).toEqual(['unread:...p']);
  expect(findings(`const A = ({ x }) => <div {...{ ['className']: x }} />;`)).toEqual(["unread:['className']: x"]);
  expect(findings(`const A = () => <div {...{ style: { color: '#f00' } }} />;`)).toEqual(["style:style: { color: '#f00' }"]);
  expect(findings(`const S = {};\nconst A = () => createElement('div', { style: S });`)).toEqual(['style:style: S']);
});

// Review round 3 (classes.js:287): honest code the helper refused. With the CSS check as the guarantee,
// the helper reads a name unless the name is truly changed: a string never is, an alias or a call that
// only reads is a read, and only a known mutation (a member write, a mutating method, Object.assign
// and kin, Reflect's writers) makes a table unread - through an alias too.
test('a string-valued name is never unread: an alias of it, String() of it, a method on it, a template of it into title or aria', () => {
  expect(findings(`const A = 'flex';\nexport const B = A;\nconst C = () => <i className={A} />;`)).toEqual(['whole:flex']);
  expect(findings(`const look = 'flex p-xs';\nconst C = () => <i className={look} title={String(look)} />;`)).toEqual(['whole:flex', 'whole:p-xs']);
  expect(findings(`const look = 'p-xs';\nconst LOUD = look.toUpperCase();\nconst C = () => <i className={look} aria-label={\`\${look} box\`} />;`)).toEqual(['whole:p-xs']);
  expect(findings(`let look = 'p-xs';\nfoo(look);\nconst C = () => <i className={look} />;`)).toEqual(['whole:p-xs']);
});

test('a table only read is read: Object.hasOwn, the in test, handed to a function, used in two places', () => {
  expect(findings(`const TONE = { a: 'p-xs' };\nconst C = ({ k }) => <i className={Object.hasOwn(TONE, k) ? TONE[k] : 'flex'} />;`)).toEqual(['whole:flex', 'whole:p-xs']);
  expect(findings(`const TONE = { a: 'p-xs' };\nlog(TONE);\nconst C = ({ k }) => <i className={TONE[k]} />;\nconst D = ({ k }) => <b className={TONE[k]} />;`)).toEqual(['whole:p-xs']);
  expect(findings(`const TONE = { a: 'p-xs' };\nconst KEYS = Object.keys(TONE).map((k) => k.toUpperCase());\nconst C = ({ k }) => <i className={TONE[k]} />;`)).toEqual(['whole:p-xs']);
});

test('an alias of a table is a read unless the alias itself is written', () => {
  expect(findings(`const A = { a: 'p-xs' };\nexport const B = A;\nconst C = ({ k }) => <i className={A[k]} />;`)).toEqual(['whole:p-xs']);
  expect(findings(`const A = { a: 'p-xs' };\nconst B = A;\nB.a = 'p-sm';\nconst C = ({ k }) => <i className={A[k]} />;`)).toEqual(['unread:A[k]']);
  expect(findings(`const A = ['flex'];\nconst B = A;\nB.push('p-sm');\nconst C = () => <i className={A.join(' ')} />;`)).toEqual(['unread:A']);
});

test('a known mutation still makes a table unread: a mutating method, Object.defineProperty, Reflect.set, a nested member write', () => {
  expect(findings(`const parts = ['flex'];\nparts.splice(0, 1, 'p-sm');\nconst C = () => <i className={parts.join(' ')} />;`)).toEqual(['unread:parts']);
  expect(findings(`const o = { k: 'flex' };\nObject.defineProperty(o, 'k', { value: 'p-sm' });\nconst C = () => <i className={o.k} />;`)).toEqual(['unread:o.k']);
  expect(findings(`const o = { k: 'flex' };\nReflect.set(o, 'k', 'p-sm');\nconst C = () => <i className={o.k} />;`)).toEqual(['unread:o.k']);
  expect(findings(`const o = { n: { k: 'flex' } };\no.n.k = 'p-sm';\nconst C = () => <i className={o.n.k} />;`)).toEqual(['unread:o.n.k']);
});

// Review round 4 (classes.js:314): a table changed out of sight read as its declared value. A table
// handed to a local function whose parameter is changed (followed through any depth), to an imported
// function or to a function value it cannot see (a parameter, an alias, a method on a local or
// imported object), or changed by a mutating method borrowed through call, apply or Reflect.apply, is
// unread. A function it can read that only reads, and a global (console, JSON), stay reads.
test('a table changed in a local helper is unread, directly and through another helper', () => {
  expect(findings(`function set(o, s) { o.k = 'p-' + s; }\nconst A = { k: 'p-xs' };\nset(A, 'sm');\nconst C = () => <i className={A.k} />;`)).toEqual(['unread:A.k']);
  expect(findings(`const set = (o) => { Object.assign(o, { k: 'p-sm' }); };\nconst A = { k: 'p-xs' };\nset(A);\nconst C = () => <i className={A.k} />;`)).toEqual(['unread:A.k']);
  expect(findings(`function inner(o) { o.k = 'p-sm'; }\nfunction outer(x) { inner(x); }\nconst A = { k: 'p-xs' };\nouter(A);\nconst C = () => <i className={A.k} />;`)).toEqual(['unread:A.k']);
  expect(findings(`function set(...xs) { xs[0].k = 'p-sm'; }\nconst A = { k: 'p-xs' };\nset(A);\nconst C = () => <i className={A.k} />;`)).toEqual(['unread:A.k']);
});

test('a borrowed mutating method changes a table: X.prototype.push.call, [].push.apply, Reflect.apply', () => {
  expect(findings(`const B = ['flex'];\nArray.prototype.push.call(B, 'p-sm');\nconst C = () => <i className={B.join(' ')} />;`)).toEqual(['unread:B']);
  expect(findings(`const B = ['flex'];\n[].push.apply(B, ['p-sm']);\nconst C = () => <i className={B.join(' ')} />;`)).toEqual(['unread:B']);
  expect(findings(`const B = ['flex'];\nReflect.apply(Array.prototype.push, B, ['p-sm']);\nconst C = () => <i className={B.join(' ')} />;`)).toEqual(['unread:B']);
});

test('a table handed to a function whose body is not in the file is unread: an import, a parameter, a method on an object', () => {
  expect(findings(`import { fill } from './fill.ts';\nconst A = { k: 'p-xs' };\nfill(A);\nconst C = () => <i className={A.k} />;`)).toEqual(['unread:A.k']);
  expect(findings(`import * as lib from './lib.ts';\nconst A = { k: 'p-xs' };\nlib.fill(A);\nconst C = () => <i className={A.k} />;`)).toEqual(['unread:A.k']);
  expect(findings(`const A = { k: 'p-xs' };\nconst C = ({ onPick }) => { onPick(A); return <i className={A.k} />; };`)).toEqual(['unread:A.k']);
});

test('a table handed to a local function that only reads it, or to a global, stays read', () => {
  expect(findings(`function show(o) { return Object.keys(o).join(','); }\nconst A = { k: 'p-xs' };\nshow(A);\nconst C = () => <i className={A.k} title={show(A)} />;`)).toEqual(['whole:p-xs']);
  expect(findings(`const A = { k: 'p-xs' };\nconsole.info(A);\nJSON.stringify(A);\nconst C = () => <i className={A.k} />;`)).toEqual(['whole:p-xs']);
  expect(findings(`const look = 'p-xs';\nimport { fill } from './fill.ts';\nfill(look);\nconst C = () => <i className={look} />;`)).toEqual(['whole:p-xs']);
});
