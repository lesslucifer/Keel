// The in-page checks (E-DESIGNSYS.W4), one self-contained function: Playwright serialises its source
// into page.evaluate, so it closes over nothing and imports nothing. It reads every loaded rule's
// selector, unescapes the class names they name, and returns each red as a subject string. Console
// errors are not in it: run.ts listens for those while a cell loads and is reached.

export interface ProbeInput {
  /** The screen's name, or 'parts'. */
  readonly label: string;
  /** The parts page reads its specimen boxes; a screen reads its main. */
  readonly parts: boolean;
}

export interface ProbeResult {
  readonly unstyled: readonly string[];
  readonly bare: readonly string[];
  readonly empty: readonly string[];
}

export function probe(input: ProbeInput): ProbeResult {
  const root = document.getElementById('root');
  if (root === null) return { unstyled: [input.label === 'parts' ? 'parts root' : `${input.label} root`], bare: [], empty: [] };

  // A class name's plain characters; `:`, `/` and `.` inside one are always escaped, so an unescaped one ends the name.
  const plain = /[A-Za-z0-9_-]/;
  const classesIn = (text: string): string[] => {
    const out: string[] = [];
    let i = 0;
    while (i < text.length) {
      if (text[i] !== '.') {
        i++;
        continue;
      }
      i++;
      let name = '';
      while (i < text.length) {
        const c = text[i] as string;
        if (c === '\\' && i + 1 < text.length) {
          name += text[i + 1];
          i += 2;
          continue;
        }
        if (!plain.test(c)) break;
        name += c;
        i++;
      }
      if (name !== '') out.push(name);
    }
    return out;
  };

  const named = new Set<string>();
  const walk = (rules: CSSRuleList): void => {
    for (const rule of Array.from(rules)) {
      const selector = (rule as CSSStyleRule).selectorText;
      if (typeof selector === 'string' && selector !== '') for (const c of classesIn(selector)) named.add(c);
      const inner = (rule as CSSGroupingRule).cssRules;
      if (inner !== undefined && inner !== null) walk(inner);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      if (sheet.cssRules !== null) walk(sheet.cssRules);
    } catch {
      // A stylesheet this page cannot read names nothing.
    }
  }

  const unstyled: string[] = [];
  const seen = new Set<string>();
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const c of Array.from(el.classList)) {
      if (!named.has(c) && !seen.has(c)) {
        seen.add(c);
        unstyled.push(`${input.label} ${el.tagName.toLowerCase()}.${c}`);
      }
    }
  }

  const bare: string[] = [];
  for (const el of Array.from(root.querySelectorAll('button, a, input, select, textarea'))) {
    if (el.getAttribute('class') !== null) continue;
    const text = (el.textContent ?? '').trim().slice(0, 30);
    bare.push(`${input.label} ${el.tagName.toLowerCase()} '${text}'`);
  }

  const empty: string[] = [];
  if (input.parts) {
    for (const box of Array.from(root.querySelectorAll('[data-specimen]'))) {
      if (box.children.length === 0 && (box.textContent ?? '').trim() === '') empty.push(`${input.label} ${box.getAttribute('data-specimen') ?? '?'}`);
    }
  } else {
    for (const main of Array.from(root.querySelectorAll('main'))) {
      if ((main.textContent ?? '').trim() === '') empty.push(`${input.label} main`);
    }
  }

  return { unstyled, bare, empty };
}
