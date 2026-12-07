/**
 * Popup — a big box centred over the dimmed window, holding one thing in full; Escape, Close or a press outside closes it, and the keyboard stays inside while it is open.
 * @tier T1 — a title, its content and a close; it knows nothing of Keel
 * @use one thing shown in full over the window: an item's detail
 * @avoid a region that is always shown — use Section · a region the owner folds away — use Fold
 * @states open · closed · Escape closes · press outside closes · focus kept inside · focus returned · long value scrolls
 * @madeof Button
 */
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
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
  const before = useRef<Element | null>(null);
  const downOnDim = useRef(false);

  // The focus goes to the title at open, unless the content already took it; at close it goes back to what had it.
  useLayoutEffect(() => {
    before.current = document.activeElement;
    if (!(box.current?.contains(document.activeElement))) titleRef.current?.focus();
    return () => {
      const back = before.current;
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      if (event.nativeEvent.isComposing) return;
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || box.current === null) return;
    const reachable = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (reachable.length === 0) {
      event.preventDefault();
      titleRef.current?.focus();
      return;
    }
    const first = reachable[0] as HTMLElement;
    const last = reachable[reachable.length - 1] as HTMLElement;
    const here = document.activeElement;
    if (event.shiftKey && (here === first || here === titleRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && here === last) {
      event.preventDefault();
      first.focus();
    }
  };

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
        onKeyDown={onKeyDown}
        className="flex max-h-popup w-popup max-w-popup flex-col overflow-hidden rounded-card border border-thick border-edge bg-card"
      >
        <div className="flex items-start gap-sm border-0 border-b border-line p-md">
          <h2 ref={titleRef} id={id} tabIndex={-1} className="m-0 min-w-0 flex-1 break-words font-serif text-section font-regular text-ink focus-visible:outline focus-visible:outline-primary">
            {title}
          </h2>
          <Button label="Close" icon={<CloseMark />} iconOnly onPress={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-md">{children}</div>
      </div>
    </div>
  );
}
