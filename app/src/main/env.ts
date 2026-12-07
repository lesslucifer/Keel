// The one rule for the environment the app hands a child it starts: the app's own, less what is the app's alone -
// Electron's variables, NODE_OPTIONS and npm's - and less any name the caller drops too. Pure.

/** `base` without undefined values, ELECTRON_*, NODE_OPTIONS, npm_* and the names in `drop`. */
export function childEnv(base: Readonly<Record<string, string | undefined>>, drop: readonly string[] = []): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS' || k.startsWith('npm_') || drop.includes(k)) continue;
    env[k] = v;
  }
  return env;
}
