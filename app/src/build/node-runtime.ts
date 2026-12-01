// The router host's Node (the owner's ruling of 2026-12-01, the epic review's B1): the packaged Keel keeps the
// RunAsNode fuse off, so its own binary cannot run the host; a pinned Node ships in Keel.app/Contents/Resources/node
// instead, and the host runs on it, detached. Nothing is downloaded, at build time or at run time: forge.config.ts's
// prePackage hook copies the build Mac's Node from the official Node.js installer (org.nodejs.node.pkg, a
// universal binary signed by the Node.js team), refuses it unless its version and its sha256 are the pinned ones,
// and thins it to the architecture being built. The signer then signs it with Keel (package-options.ts perFileSign:
// the hardened runtime and NODE_ENTITLEMENTS). Imports only node: built-ins, so a node test runs it.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

export interface NodePin {
  /** `node -v` of the pinned binary. */
  version: string;
  /** sha256 of the pinned binary, as installed (before thinning). */
  sha256: string;
  /** Where the official installer puts it. KEEL_NODE_RUNTIME may name another copy of the same bytes. */
  source: string;
  /** The architectures the binary holds, by Forge's names. */
  archs: readonly string[];
}

/** The official Node.js macOS installer's v24.18.0, universal (arm64, x86_64), team HX7739G8FX. */
export const NODE_PIN: Readonly<NodePin> = Object.freeze({
  version: 'v24.18.0',
  sha256: 'bf0cea6ab3631b6b53a9709ed54d62608dd0725187426d34d4d6af6644c5197f',
  source: '/usr/local/bin/node',
  archs: Object.freeze(['arm64', 'x64']),
});

/** Where the build puts the thinned copy (app/, gitignored); forge's extraResource ships it as Resources/node. */
export const NODE_RUNTIME_DIR = '.node-runtime';
export const NODE_RUNTIME_NAME = 'node';

/** Forge's arch names to lipo's. */
const LIPO_ARCH: Readonly<Record<string, string>> = Object.freeze({ arm64: 'arm64', x64: 'x86_64' });

export interface PrepareParts {
  /** `<binary> -v`; the real one runs it. */
  version?: (binary: string) => string;
  /** lipo -thin <arch> <from> -output <to>; the real one runs /usr/bin/lipo. */
  thin?: (from: string, arch: string, to: string) => void;
}

/**
 * Copy the pinned Node into `<appRoot>/.node-runtime/node` for `arch`, checked: the source's sha256 and its version
 * must be the pin's, and `arch` one it holds. Throws, naming what differs, on any mismatch: the build stops there.
 */
export function prepareNodeRuntime(appRoot: string, arch: string, source = NODE_PIN.source, pin: Readonly<NodePin> = NODE_PIN, parts: PrepareParts = {}): string {
  if (!pin.archs.includes(arch)) throw new Error(`the router's Node is pinned for ${pin.archs.join(' and ')}, not ${arch}`);
  const sha = createHash('sha256').update(readFileSync(source)).digest('hex');
  if (sha !== pin.sha256) throw new Error(`${source} is not the pinned Node: sha256 ${sha}, pinned ${pin.sha256} (${pin.version}, the official Node.js installer)`);
  const version = (parts.version ?? ((b) => execFileSync(b, ['-v'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })))(source).trim();
  if (version !== pin.version) throw new Error(`${source} says ${version}, pinned ${pin.version}`);
  const dir = path.join(appRoot, NODE_RUNTIME_DIR);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, NODE_RUNTIME_NAME);
  const thin = parts.thin ?? ((from, a, to) => execFileSync('/usr/bin/lipo', ['-thin', a, from, '-output', to], { stdio: 'ignore' }));
  const lipoArch = LIPO_ARCH[arch];
  if (pin.archs.length > 1 && lipoArch !== undefined) thin(source, lipoArch, out);
  else copyFileSync(source, out);
  chmodSync(out, 0o755);
  return out;
}
