// The http and https addresses in a run's words (E-APPSIGN.W4), so the window draws each as a link the owner
// may click: the click asks the main part (link.open), which shows the full address before anything opens.
// Any other scheme is not found here, so it stays text. Pure: no import.

/** An address: http or https, up to the first space, quote, bracket or backtick; a closing stop or comma left out. */
const ADDRESS = /\bhttps?:\/\/[^\s<>"'`]+/g;
const TRAILING = /[.,;:!?)\]}]+$/;

/** `text` cut into its parts: plain text, and each http(s) address found in it, in order. */
export function splitLinks(text: string): Array<{ text: string; link: boolean }> {
  const out: Array<{ text: string; link: boolean }> = [];
  let at = 0;
  for (const m of String(text).matchAll(ADDRESS)) {
    const start = m.index ?? 0;
    const address = m[0].replace(TRAILING, '');
    if (address.length <= 'https://'.length) continue;
    if (start > at) out.push({ text: text.slice(at, start), link: false });
    out.push({ text: address, link: true });
    at = start + address.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), link: false });
  return out;
}
