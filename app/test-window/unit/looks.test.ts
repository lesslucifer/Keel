// The browser mode's looks (fake/looks.ts): every scenario, router state, view and appearance says in words what it
// shows and where, and a choice the Board does not draw says so with no region.
import { expect, test } from 'vitest';
import { ROUTER_NAMES, SCENARIO_NAMES, VIEW_NAMES } from '../../src/window/fake/fixtures.ts';
import { REGIONS, REGION_WORDS, ROUTER_LOOKS, SCENARIO_LOOKS, SCHEME_LOOKS, VIEW_LOOKS } from '../../src/window/fake/looks.ts';

test('every scenario, router state and view has a look, and no look is left over', () => {
  expect(Object.keys(SCENARIO_LOOKS).sort()).toEqual([...SCENARIO_NAMES].sort());
  expect(Object.keys(ROUTER_LOOKS).sort()).toEqual([...ROUTER_NAMES].sort());
  expect(Object.keys(VIEW_LOOKS).sort()).toEqual(['own', ...VIEW_NAMES].sort());
});

test('each look is a sentence, and its region is one the Board marks, or none', () => {
  const all = [...Object.values(SCENARIO_LOOKS), ...Object.values(ROUTER_LOOKS), ...Object.values(VIEW_LOOKS)];
  for (const look of all) {
    expect(look.text).toMatch(/\S.*[.']$/);
    expect(look.where === null || (REGIONS as readonly string[]).includes(look.where)).toBe(true);
  }
  for (const region of REGIONS) expect(REGION_WORDS[region]).toMatch(/\S/);
});

test('a choice with no region says the Board draws nothing different, and one with a region never does', () => {
  const all = [...Object.values(SCENARIO_LOOKS), ...Object.values(ROUTER_LOOKS), ...Object.values(VIEW_LOOKS)];
  for (const look of all) expect(look.text.startsWith('The Board draws nothing different'), look.text).toBe(look.where === null);
});

test('every router state looks at the router chip, and the appearance has a sentence each', () => {
  for (const look of Object.values(ROUTER_LOOKS)) expect(look.where).toBe('router');
  expect(Object.keys(SCHEME_LOOKS).sort()).toEqual(['dark', 'light', 'mac']);
});
