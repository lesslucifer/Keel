// The real pseudo-terminal (E-APPSIGN.W4): node-pty, a native package built for Electron. Only the shell
// (index.ts) imports this file and no node test reaches it (keel check installs nothing native), so the
// real pty is proven by the epic test and the live check alone (DEC-73, DEC-78). node-pty 1.1.0's macOS
// prebuilds ship spawn-helper without its execute bit; it is set here when the file is writable (an
// unpacked install), or the shell's start fails with posix_spawnp's words in the window.

import { accessSync, chmodSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { PtyLike, SpawnPty } from './host.ts';

interface NodePty {
  spawn(file: string, args: string[], options: { name: string; cwd: string; env: Record<string, string>; cols: number; rows: number }): {
    onData(cb: (d: string) => void): unknown;
    onExit(cb: (e: { exitCode: number; signal?: number }) => void): unknown;
    write(d: string): void;
    resize(c: number, r: number): void;
    kill(signal?: string): void;
    pause(): void;
    resume(): void;
  };
}

function helperExecutable(require: NodeJS.Require): void {
  try {
    const root = path.dirname(require.resolve('node-pty/package.json'));
    for (const arch of ['darwin-arm64', 'darwin-x64']) {
      const helper = path.join(root.replace('app.asar', 'app.asar.unpacked'), 'prebuilds', arch, 'spawn-helper');
      if (!existsSync(helper)) continue;
      try {
        accessSync(helper, constants.X_OK);
      } catch {
        chmodSync(helper, 0o755);
      }
    }
  } catch {
    // Not writable or not found: node-pty's own error says so when the shell starts.
  }
}

/** node-pty's spawn behind the host's interface. */
export function realSpawn(): SpawnPty {
  const require = createRequire(__filename);
  helperExecutable(require);
  const pty = require('node-pty') as NodePty;
  return (file, args, o): PtyLike => {
    const p = pty.spawn(file, [...args], { name: 'xterm-256color', cwd: o.cwd, env: o.env, cols: o.cols, rows: o.rows });
    return {
      onData: (cb) => void p.onData(cb),
      onExit: (cb) => void p.onExit((e) => cb(e.exitCode)),
      write: (d) => p.write(d),
      resize: (c, r) => p.resize(c, r),
      kill: (s) => p.kill(s),
      pause: () => p.pause(),
      resume: () => p.resume(),
    };
  };
}
