// One button's run (E-APPSIGN.W3): the program with its checked argv, no shell, in its checked folder, with
// no timeout (a sign-off waits for a key's touch; a merge for its hooks), and no input: stdin is closed,
// the process leads a session of its own (detached), so it has no terminal to ask on, and git's and ssh's
// own prompts are off. A run that needs a passphrase, a password or a PIN therefore fails at once with its
// words. Its output reaches the caller as it arrives, decoded as UTF-8 across chunk edges. Stop sends
// SIGINT to its whole process group, as Ctrl-C in a terminal would. This is the second spawn point beside
// commands.ts capture(); only run/run.ts calls it, with a line values.ts built.

import { spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { childEnv, EXIT_GRACE_MS } from '../commands.ts';

/** What a run takes from the app's environment beyond childEnv's: the agent socket, so a key in ssh-agent (a touch key too) can sign or push. */
export const RUN_ENV_KEYS: readonly string[] = Object.freeze(['SSH_AUTH_SOCK']);

/**
 * The prompts a run turns off: git's username and password prompt and ssh's askpass. ssh itself keeps the
 * owner's own config and core.sshCommand (review round 1, runner.ts:19): a run leads a session with no
 * terminal, so ssh has nowhere to ask a passphrase or a host-key question and fails at once instead.
 */
export const NO_PROMPTS: Readonly<Record<string, string>> = Object.freeze({
  GIT_TERMINAL_PROMPT: '0',
  SSH_ASKPASS_REQUIRE: 'never',
  GIT_EDITOR: 'true',
});

/** A run's environment: childEnv's (the login PATH, LC_ALL=C, the account variables), the agent socket, the prompts off. */
export function runEnv(pathEntries: readonly string[], source: Record<string, string | undefined> = process.env): Record<string, string> {
  const env = childEnv(pathEntries, source);
  for (const k of RUN_ENV_KEYS) {
    const v = source[k];
    if (typeof v === 'string' && v !== '') env[k] = v;
  }
  return { ...env, ...NO_PROMPTS };
}

export interface RunEnd {
  /** The exit code; null when a signal ended it or it never started. */
  code: number | null;
  signal: string | null;
  /** Why it never started (ENOENT, EACCES, ...), else null. */
  startError: string | null;
  /** Stop… was asked before it ended. */
  stopped: boolean;
}

export interface Running {
  /** Interrupt the run as Ctrl-C would (SIGINT to its process group); a second call does the same again. */
  stop(): void;
  readonly ended: Promise<RunEnd>;
}

/** Start `file` with `args` in `cwd` with exactly `env`; `onOutput` gets each piece of stdout and stderr, in order of arrival. Never throws. */
export function startRun(file: string, args: readonly string[], env: Record<string, string>, cwd: string, onOutput: (text: string) => void): Running {
  let stopped = false;
  let child: ChildProcess | undefined;
  let resolve!: (e: RunEnd) => void;
  const ended = new Promise<RunEnd>((r) => {
    resolve = r;
  });
  let settled = false;
  const done = (e: RunEnd) => {
    if (settled) return;
    settled = true;
    resolve(e);
  };
  try {
    child = spawn(file, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], env, cwd, detached: true });
  } catch (e) {
    done({ code: null, signal: null, startError: (e as NodeJS.ErrnoException).code ?? String(e), stopped });
    return { stop: () => undefined, ended };
  }
  const started = child;
  started.on('error', (e: NodeJS.ErrnoException) => done({ code: null, signal: null, startError: e.code ?? e.message, stopped }));
  for (const stream of [started.stdout, started.stderr]) {
    if (stream === null) continue;
    const decoder = new StringDecoder('utf8');
    stream.on('data', (b: Buffer) => {
      const t = decoder.write(b);
      if (t !== '') onOutput(t);
    });
    stream.on('end', () => {
      const t = decoder.end();
      if (t !== '') onOutput(t);
    });
  }
  // 'close': the program exited and its pipes are done, so its last words have arrived. A job it left may
  // hold the pipes open for ever: then its own exit answers, EXIT_GRACE_MS later.
  started.on('close', (code, signal) => done({ code, signal, startError: null, stopped }));
  started.on('exit', (code, signal) => {
    setTimeout(() => done({ code, signal, startError: null, stopped }), EXIT_GRACE_MS).unref();
  });
  return {
    stop: () => {
      if (settled) return;
      stopped = true;
      try {
        if (started.pid !== undefined) process.kill(-started.pid, 'SIGINT');
      } catch {
        started.kill('SIGINT');
      }
    },
    ended,
  };
}
