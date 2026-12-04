// The shots probe (shots/probe.ts) in jsdom: an unknown class, a bare control, an empty specimen and an
// empty main are each found; a clean page, a rule inside @media and Tailwind's escaped class name are not.
import { afterEach, expect, test } from 'vitest';
import { probe } from '../../shots/probe.ts';

afterEach(() => {
  document.head.querySelectorAll('style').forEach((s) => s.remove());
  document.body.innerHTML = '';
});

/** A loaded stylesheet with `css` and a #root holding `html`. */
function page(css: string, html: string): void {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  document.body.innerHTML = `<div id="root">${html}</div>`;
}

test('a class no loaded rule names is unstyled, reported as <screen> <tag>.<class>', () => {
  page('.known { color: red; }', '<span class="known">ok</span><span class="not-a-token">x</span>');
  expect(probe({ label: 'parts', parts: true })).toEqual({ unstyled: ['parts span.not-a-token'], bare: [], empty: [] });
});

test('a rule inside @media and a Tailwind-escaped class name are both read', () => {
  page('@media (min-width: 1px) { .inside { color: red; } }\n.hover\\:bg-ink\\/hover:hover { color: red; }', '<p class="inside">a</p><p class="hover:bg-ink/hover">b</p>');
  expect(probe({ label: 'waits', parts: false }).unstyled).toEqual([]);
});

test('a button, a or input with no class attribute is bare, with the first 30 characters of its text', () => {
  page('.known { color: red; }', '<button>bare</button><button class="known">styled</button><a href="#">a link</a><input value="x" />');
  expect(probe({ label: 'waits', parts: false }).bare).toEqual(["waits button 'bare'", "waits a 'a link'", "waits input ''"]);
});

test('on the parts page an empty specimen box is empty; a drawn one is not', () => {
  page('.box { color: red; }', '<div data-specimen="Empty:default" class="box"></div><div data-specimen="Filled:default" class="box"><span>drawn</span></div>');
  expect(probe({ label: 'parts', parts: true }).empty).toEqual(['parts Empty:default']);
});

test('on a screen an empty main is empty, and a main with text is not', () => {
  page('', '<main></main>');
  expect(probe({ label: 'history', parts: false }).empty).toEqual(['history main']);
  page('', '<main>the list</main>');
  expect(probe({ label: 'history', parts: false }).empty).toEqual([]);
});

test('a clean page finds none of the three', () => {
  page('.known { color: red; }', '<main><span class="known">x</span><button class="known">ok</button></main>');
  expect(probe({ label: 'projects', parts: false })).toEqual({ unstyled: [], bare: [], empty: [] });
});
