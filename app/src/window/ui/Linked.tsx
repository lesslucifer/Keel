// Text with its http and https addresses drawn as links (E-APPSIGN.W4). A click asks the main part
// (link.open), which shows the full address in a dialog before the browser gets it; nothing opens from
// here. The text arrives already through visible(), so a hidden character shows as its mark.
import { splitLinks } from '../../shared/link-text.ts';
import type { ActionView } from '../hooks.ts';

export function Linked({ text, action }: { text: string; action: ActionView }) {
  return (
    <>
      {splitLinks(text).map((part, i) =>
        part.link ? (
          <button key={i} type="button" className="cursor-pointer text-ink underline" disabled={action.busy} onClick={() => void action.run({ name: 'link.open', args: { link: part.text } })}>
            {part.text}
          </button>
        ) : (
          part.text
        ),
      )}
    </>
  );
}
