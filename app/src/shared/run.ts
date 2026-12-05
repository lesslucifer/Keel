// A run's code (E-APPRUN.W3): the one way the main part and the window name a run from an item or an action
// (the output file's name, a run's item and action fields, and the panel's per-item lock). Pure and shared:
// the window computes the same code the main part stored on the run, so it can tell which runs belong to an
// item without knowing the main part's code.

/**
 * The run code for `text`: lowercased, every run of characters outside a-z0-9 turned into one dash, the
 * dashes at either end dropped, and the result cut to `cap` characters ('run' when nothing is left).
 */
export function runCode(text: string, cap: number): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (slug === '' ? 'run' : slug).slice(0, cap);
}
