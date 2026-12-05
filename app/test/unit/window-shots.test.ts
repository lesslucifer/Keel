import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { windowOptions } from '../../src/main/window-options.ts';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('the shots window pins the shipped window size: window.cjs WIDTH and HEIGHT match windowOptions()', () => {
  const source = readFileSync(path.join(APP, 'shots', 'window.cjs'), 'utf8');
  const width = Number(/const WIDTH = (\d+);/.exec(source)?.[1]);
  const height = Number(/const HEIGHT = (\d+);/.exec(source)?.[1]);
  const shipped = windowOptions('/app/preload.cjs');
  assert.equal(width, shipped.width, 'shots WIDTH drifted from windowOptions().width');
  assert.equal(height, shipped.height, 'shots HEIGHT drifted from windowOptions().height');
});
