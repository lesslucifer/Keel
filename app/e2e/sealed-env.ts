// The one env seal of the app e2e worlds (sign-world.ts and world.ts): the caller's variables minus Keel's (KEEL_*:
// the app's seams, and the owner's Keel - an inherited KEEL_HOME made the app run the installed keel, E-APPBUILD.W9),
// git's (GIT_*) and DROPPED_ENV, then the world's HOME, ZDOTDIR and XDG_CONFIG_HOME and no
// system gitconfig. An inherited ZDOTDIR made zsh read the owner's startup files (E-APPSIGN, 2026-11-29); in Keel's
// box his ~/.gitconfig and ~/.config are denied and git dies on that read (E-WEXCEPT.W4). Each world sets its PATH.

/** Caller variables the app under test never gets: a shell's startup hook (BASH_ENV, ENV) and the caller's ssh agent. */
export const DROPPED_ENV = new Set(['BASH_ENV', 'ENV', 'SSH_AUTH_SOCK']);

/** `base` sealed to the world at `root`, with `path` as its PATH. */
export function sealedEnv(base: Record<string, string | undefined>, root: string, path: (callerPath: string | undefined) => string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !k.startsWith('KEEL_') && !k.startsWith('GIT_') && !DROPPED_ENV.has(k)) out[k] = v;
  return { ...out, HOME: root, ZDOTDIR: root, XDG_CONFIG_HOME: root, GIT_CONFIG_NOSYSTEM: '1', PATH: path(out.PATH) };
}
