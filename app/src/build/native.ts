// E-APPSIGN.W5, packaging node-pty (W4's carry-over): Forge's Vite plugin packs .vite/ alone, so a packaged
// Keel.app had no node-pty and its terminal could not start a shell. forge.config.ts's packageAfterCopy hook
// calls copyNodePty: node-pty's runtime files (package.json, LICENSE, lib/ without tests and source maps, and
// the macOS prebuilds) go into the build's node_modules/node-pty, and spawn-helper gets its execute bit there
// (node-pty 1.1.0's prebuilds ship it without one; inside the signed app nothing may chmod it later). The
// packager then keeps node-pty outside the asar (ASAR_UNPACK): a native module and an executable cannot run
// from inside one, and node-pty itself looks for spawn-helper under app.asar.unpacked. Imports only node:
// built-ins, so a node test runs it on a real folder.

import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * The packager's asar option: node-pty's files, and the router host's bundle (B1: the Node Keel ships runs it,
 * and a plain Node cannot read inside an asar), stay unpacked beside app.asar.
 */
export const ASAR_UNPACK = '{**/node_modules/node-pty/**,**/.vite/build/router-host.cjs}';

/** The macOS prebuilds packaged: both Mac architectures, never Windows'. */
export const PREBUILDS: readonly string[] = Object.freeze(['darwin-arm64', 'darwin-x64']);

/** Whether node-pty's file at `rel` (posix, from its root) is one the packaged app runs. */
export function shipped(rel: string): boolean {
  if (rel === 'package.json' || rel === 'LICENSE') return true;
  if (rel.startsWith('lib/')) return rel.endsWith('.js') && !rel.endsWith('.test.js');
  const m = /^prebuilds\/([^/]+)\/[^/]+$/.exec(rel);
  return m !== null && PREBUILDS.includes(m[1] as string);
}

function walk(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = rel === '' ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/** Copy node-pty's shipped files from `from` (its installed folder; a pnpm link is followed) into `buildPath`/node_modules/node-pty; spawn-helper made executable. Answers the files copied; fails when a prebuild's pty.node or spawn-helper is missing. */
export function copyNodePty(from: string, buildPath: string): string[] {
  const src = realpathSync(from);
  const dest = path.join(buildPath, 'node_modules', 'node-pty');
  const files = walk(src).filter(shipped).sort();
  for (const arch of PREBUILDS) {
    for (const f of ['pty.node', 'spawn-helper']) {
      if (!files.includes(`prebuilds/${arch}/${f}`)) throw new Error(`node-pty at ${src} has no prebuilds/${arch}/${f}: the packaged terminal could not start a shell`);
    }
  }
  for (const rel of files) {
    const to = path.join(dest, ...rel.split('/'));
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(path.join(src, ...rel.split('/')), to);
    if (path.basename(rel) === 'spawn-helper') chmodSync(to, 0o755);
  }
  return files;
}

/** Whether `file` exists and has its owner's execute bit. */
export function executable(file: string): boolean {
  return existsSync(file) && (statSync(file).mode & 0o100) !== 0;
}
