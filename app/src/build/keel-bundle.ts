// The Keel folder Keel.app carries (E-APPBUNDLE.W5): forge.config.ts's prePackage hook builds keel for the arch being
// packaged (cargo build --release --target <arch>-apple-darwin, from the repository root) and runs that very binary
// with `bundle write`, which writes the whole folder - binary, plugin, scripts, settings - into app/.keel-bundle/keel.
// extraResource ships it as Resources/keel; the signer signs Resources/keel/bin/keel (package-options.ts). The folder
// holds the binary that wrote it (its manifest's hashes name it), so the target binary must run here: the same
// architecture directly, x86_64 on Apple Silicon through Rosetta; one that cannot run stops the build with one line.
// Imports only node: built-ins, so a node test runs it.

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

/** Where the build writes the folder (app/, gitignored), and its name in Resources. */
export const KEEL_BUNDLE_DIR = '.keel-bundle';
export const KEEL_RESOURCE = 'keel';

/** Forge's arch names to cargo's targets. */
const TARGETS: Readonly<Record<string, string>> = Object.freeze({ arm64: 'aarch64-apple-darwin', x64: 'x86_64-apple-darwin' });

/** The cargo target triple for a Forge arch, or why not. */
export function cargoTarget(arch: string): string {
  const t = TARGETS[arch];
  if (t === undefined) throw new Error(`Keel's own keel is built for ${Object.keys(TARGETS).join(' and ')}, not ${arch}`);
  return t;
}

/** Where the folder is written and where extraResource reads it. */
export function bundleFolder(appRoot: string): string {
  return path.join(appRoot, KEEL_BUNDLE_DIR, KEEL_RESOURCE);
}

export interface Step {
  file: string;
  args: readonly string[];
  cwd: string;
}

/** The two steps for `arch`: the release build at the repository root, then the built binary's `bundle write`. */
export function bundleSteps(appRoot: string, arch: string): Step[] {
  const repo = path.dirname(appRoot);
  const target = cargoTarget(arch);
  return [
    { file: 'cargo', args: ['build', '--release', '--target', target], cwd: repo },
    { file: path.join(repo, 'target', target, 'release', 'keel'), args: ['bundle', 'write', bundleFolder(appRoot)], cwd: repo },
  ];
}

export interface BundleParts {
  /** Runs a step, throwing on failure; the real one is execFileSync with its output shown. */
  run?: (s: Step) => void;
}

const real = (s: Step): void => {
  execFileSync(s.file, [...s.args], { cwd: s.cwd, stdio: 'inherit' });
};

/**
 * Build keel for `arch` and write the folder; returns the folder. The old folder is removed first, so a file Keel no
 * longer ships never rides along. A step that fails stops the build with the step named, and for the second step the
 * architecture's reason.
 */
export function prepareKeelBundle(appRoot: string, arch: string, parts: BundleParts = {}): string {
  const [build, write] = bundleSteps(appRoot, arch) as [Step, Step];
  const run = parts.run ?? real;
  const out = bundleFolder(appRoot);
  rmSync(path.dirname(out), { recursive: true, force: true });
  mkdirSync(path.dirname(out), { recursive: true });
  try {
    run(build);
  } catch (e) {
    throw new Error(`building keel for ${arch} failed (${build.file} ${build.args.join(' ')}); is the Rust target installed? rustup target add ${cargoTarget(arch)}: ${(e as Error).message}`);
  }
  try {
    run(write);
  } catch (e) {
    throw new Error(`the ${arch} keel could not write its folder (${write.file} bundle write): it must run on this Mac (x86_64 runs through Rosetta on Apple Silicon): ${(e as Error).message}`);
  }
  return out;
}
