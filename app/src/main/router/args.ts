// The router the app runs (E-APPLIVE.W2): its fixed argument list, its environment and its folder.
// The host (host.ts) starts claude with exactly these arguments in the project's main checkout; nothing
// the owner or a worker types reaches the argument list. --setting-sources project,local keeps the
// project's router guard and its allow lines and loads no user-level channel (Telegram); the marker
// KEEL_ROUTER_MODE=app tells the guard and the router itself that it works for the app only.

import { createHash } from 'node:crypto';
import path from 'node:path';
import { ROUTER_NAME } from '../../shared/names.ts';

/** The environment variable that marks a router the app started. */
export const MODE_VAR = 'KEEL_ROUTER_MODE';
export const MODE_APP = 'app';

/** The prompt appended to the router's system prompt. */
export const APP_PROMPT = "You run in app mode: follow keel-router 'App mode'.";

/**
 * The app's start signal (E-APPLIVE.W4, review): the one fixed line the host writes to claude's input right after
 * it starts it. claude in -p stream-json mode runs no turn until a user line arrives, so without it the router
 * never catches up. It is the app's, never the owner's word: it does not carry the "Owner (app):" prefix.
 */
export const START_TEXT = 'App: the router has started. Catch up from disk and git (keel-router App mode, at every start), then sync end; put Ready if nothing else waits on the owner.';

/** The longest unix socket path macOS takes (sun_path is 104 bytes with its terminating NUL). */
export const SOCKET_PATH_CAP = 103;


/**
 * The Keel folder as the router's start reads it (E-APPBUNDLE.W5): the folder, its keel and the persona text of
 * settings/agents.json. index.ts reads them; nothing here touches the disk.
 */
export interface KeelParts {
  folder: string;
  bin: string;
  /** The text of <folder>/settings/agents.json, handed to --agents as it is. */
  agents: string;
}

/**
 * claude's arguments for the app's router; `name` adds -n <name>. With the Keel folder the router loads its plugin
 * (skills and the doc check), its settings file (the guard) and its persona from there, so the project ships none of
 * them: --plugin-dir takes several values, so every flag after it starts with --.
 */
export function routerArgs(name?: string, keel?: KeelParts): string[] {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--setting-sources', 'project,local',
    '--strict-mcp-config',
  ];
  if (keel !== undefined) {
    args.push(
      '--plugin-dir', path.join(keel.folder, 'plugin'),
      '--settings', path.join(keel.folder, 'settings', 'router.json'),
      '--agents', keel.agents,
      '--agent', 'router',
    );
  }
  args.push('--append-system-prompt', APP_PROMPT);
  if (name !== undefined) {
    if (!ROUTER_NAME.test(name)) throw new Error(`the router's name must be ${ROUTER_NAME.source}: ${JSON.stringify(name)}`);
    args.push('-n', name);
  }
  return args;
}

/**
 * The router's environment: `base` (the app's login-shell environment) with the app-mode marker. With the Keel
 * folder, its keel's folder goes first on PATH (so `keel` in every router command is the app's) and KEEL_HOME names the
 * folder, so the router's hooks read the very folder its flags came from, never another version or none (review M1).
 */
export function routerEnv(base: Readonly<Record<string, string | undefined>>, keel?: Pick<KeelParts, 'bin' | 'folder'>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS' || k.startsWith('npm_')) continue;
    env[k] = v;
  }
  env[MODE_VAR] = MODE_APP;
  if (keel !== undefined) {
    env.PATH = keelFirst(path.dirname(keel.bin), env.PATH);
    env.KEEL_HOME = keel.folder;
  }
  return env;
}

/** `dir` first on a PATH string, its other occurrences dropped. */
export function keelFirst(dir: string, pathValue: string | undefined): string {
  const rest = (pathValue ?? '').split(':').filter((d) => d !== '' && d !== dir);
  return [dir, ...rest].join(':');
}

/** A project's key: 12 hex of the sha256 of its main checkout's real path. */
export function projectKey(realCheckout: string): string {
  return createHash('sha256').update(realCheckout).digest('hex').slice(0, 12);
}

/**
 * The app's router's fixed name (E-APPLIVE.W4): router- and the project's key, so -n is on every start the
 * app makes, unique per main checkout, inside NAME, and typed by no one. Workers report to it by this name.
 */
export function routerName(realCheckout: string): string {
  return `router-${projectKey(realCheckout)}`;
}

/** The router's folder for a project: <app folder>/router/<key>/. */
export function routerFolder(appDir: string, realCheckout: string): string {
  return path.join(appDir, 'router', projectKey(realCheckout));
}

/** The files in a router's folder. */
export function routerFiles(folder: string) {
  return {
    run: path.join(folder, 'run.json'),
    socket: path.join(folder, 'r.sock'),
    out: path.join(folder, 'out.jsonl'),
    outOld: path.join(folder, 'out.1.jsonl'),
    err: path.join(folder, 'host.log'),
    exit: path.join(folder, 'exit.json'),
    lock: path.join(folder, 'start.lock'),
  };
}

/** The socket path, or an error when it is over the cap (bytes, as the kernel counts). */
export function socketPath(folder: string): string {
  const p = routerFiles(folder).socket;
  if (Buffer.byteLength(p) > SOCKET_PATH_CAP) throw new Error(`the router's socket path is ${Buffer.byteLength(p)} bytes, over ${SOCKET_PATH_CAP}: ${p}`);
  return p;
}
