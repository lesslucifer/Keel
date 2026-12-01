// Which program runs the router's host (the owner's ruling of 2026-12-01, the epic review's B1). Packaged, Keel's
// own binary cannot: the RunAsNode fuse is off, and it would only start a second Keel, which quits on the
// single-instance lock. So the packaged app runs the Node it ships (Resources/node, src/build/node-runtime.ts).
// Unpackaged (development, the epic test), a node already there: KEEL_APP_NODE, an absolute path the e2e world
// sets and the packaged app ignores, else the first node on the login shell's PATH. Never Keel's own binary, and
// never ELECTRON_RUN_AS_NODE. Pure but for the injected file check.

import path from 'node:path';

/** The shipped Node's name in Resources: src/build/node-runtime.ts NODE_RUNTIME_NAME (a test holds them equal; the app never imports src/build). */
export const BUNDLED_NODE = 'node';

export interface HostProgramParts {
  packaged: boolean;
  /** process.resourcesPath: Keel.app/Contents/Resources when packaged. */
  resourcesPath: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The login shell's PATH, in order. */
  pathEntries: readonly string[];
  /** Whether `file` is an executable file. */
  executable(file: string): boolean;
}

/**
 * The host's bundle beside the main part's: packaged, the copy unpacked beside app.asar (src/build/native.ts
 * ASAR_UNPACK), since the Node Keel ships cannot read inside an asar; unpackaged, the build's own.
 */
export function hostScript(dirname: string, packaged: boolean): string {
  const file = path.join(dirname, 'router-host.cjs');
  const asar = `${path.sep}app.asar${path.sep}`;
  return packaged && file.includes(asar) ? file.replace(asar, `${path.sep}app.asar.unpacked${path.sep}`) : file;
}

/** The node that runs router-host.cjs, or why there is none. */
export function hostProgram(p: HostProgramParts): string | { why: string } {
  if (p.packaged) {
    const bundled = path.join(p.resourcesPath, BUNDLED_NODE);
    return p.executable(bundled) ? bundled : { why: `Keel's own Node is missing (${bundled}): reinstall Keel` };
  }
  const seam = p.env.KEEL_APP_NODE;
  if (seam !== undefined && seam !== '') {
    return path.isAbsolute(seam) && p.executable(seam) ? seam : { why: `KEEL_APP_NODE is no executable absolute path: ${seam}` };
  }
  for (const dir of p.pathEntries) {
    if (!path.isAbsolute(dir)) continue;
    const node = path.join(dir, 'node');
    if (p.executable(node)) return node;
  }
  return { why: 'no node on the PATH to run the router\'s host (unpackaged Keel): install Node or set KEEL_APP_NODE' };
}
