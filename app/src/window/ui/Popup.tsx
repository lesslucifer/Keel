/**
 * Popup — a big box centred over the dimmed window, holding one thing in full; Escape, Close or a press outside closes it, and the keyboard stays inside while it is open.
 * @tier T1 — a title, its content and a close; it knows nothing of Keel
 * @use one thing shown in full over the window: an item's detail
 * @avoid a region that is always shown — use Section · a region the owner folds away — use Fold
 * @states open · closed · Escape closes · press outside closes · focus kept inside · focus returned · long value scrolls
 * @madeof Button
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Button } from './Button.tsx';

export interface PopupProps {
  /** What is open, in words: the heading and the dialog's name. */
  title: string;
  /** Escape, Close, or a press that starts and ends on the dim layer. */
  onClose: () => void;
  /** What it holds in full. */
  children?: ReactNode;
}

/** Everything the keyboard reaches inside the box, in reading order. */
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function CloseMark() {
  return (
    <svg viewBox="0 0 12 12" className="h-sm w-sm" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M2 2l8 8M10 2l-8 8" />
    </svg>
  );
}

export function Popup({ title, onClose, children }: PopupProps) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Read at render, before any child's layout effect can take the focus; a child that opens at its own step focuses before this effect runs.
  const [before] = useState<Element | null>(() => document.activeElement);
  const downOnDim = useRef(false);

  // The focus goes to the title at open, unless the content already took it; at close it goes back to the opener.
  useLayoutEffect(() => {
    if (!(box.current?.contains(document.activeElement))) titleRef.current?.focus();
    return () => {
      const back = before;
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);

  // Escape and Tab are held on the document, not the dialog: a press on plain text inside the box lands the focus on the page, where the dialog's own keys never arrive.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (event.isComposing) return;
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || box.current === null) return;
      const reachable = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = reachable[0];
      const last = reachable[reachable.length - 1];
      if (first === undefined || last === undefined) {
        event.preventDefault();
        box.current.focus();
        return;
      }
      const here = document.activeElement;
      if (!box.current.contains(here)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (here === first || here === titleRef.current || here === box.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && here === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    downOnDim.current = event.target === event.currentTarget;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const onDim = downOnDim.current && event.target === event.currentTarget;
    downOnDim.current = false;
    if (onDim) onClose();
  };

  return (
    <div
      data-popup=""
      className="absolute inset-0 z-popup flex items-center justify-center bg-dim/50 p-lg"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        downOnDim.current = false;
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        className="flex max-h-popup w-popup max-w-popup flex-col overflow-hidden rounded-card border border-thick border-edge bg-card"
      >
        <div className="flex items-start gap-sm border-0 border-b border-line p-md">
          <h2 ref={titleRef} id={id} tabIndex={-1} className="m-0 min-w-0 flex-1 break-words font-serif text-section font-regular text-ink focus:outline-none">
            {title}
          </h2>
          <Button label="Close" icon={<CloseMark />} iconOnly onPress={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-md">{children}</div>
      </div>
    </div>
  );
}
