/**
 * Graph — the picked root item's graph: its tiles in columns, solid lines to children, dashed lines from dependencies; a tile moves by drag or by the arrow keys.
 * @tier T3 — a panel the Board composes in its middle: it places items, and owns no one Keel mapping
 * @use the picked root item's graph in the middle: its tiles, their lines, moved by drag and keys
 * @avoid one root item in the left pane — use RootCard · one item alone — use Tile
 * @states laid out · one moved · dragging · no parts · a dependency outside · long value wraps · off
 * @madeof Tile · Button
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { GAP, GUESS_HEIGHT, TILE_WIDTH, edgesOf, layout, nudge, path, type Place, type TileData } from '../graph.ts';
import { Button } from './Button.tsx';
import { Tile } from './Tile.tsx';

export interface GraphProps {
  /** The graph's items, computed by graph.ts from the rows under the picked root: the root first. */
  tiles: readonly TileData[];
  /** The places the owner gave tiles, by item code; the caller holds them until the window closes. */
  moved: Readonly<Record<string, Place>>;
  /** A tile's new place after a drag or a key. */
  onMove: (id: string, place: Place) => void;
  /** Lay out again: the caller forgets the shown graph's moves. */
  onLayOut: () => void;
  /** The picked tile's code. */
  picked: string | null;
  /** A press of a tile. */
  onPick: (id: string) => void;
  /** A link pressed on a tile: the item and the link's index. */
  onOpenLink: (id: string, index: number) => void;
  /** An action's button pressed on a tile: the item and the action. */
  onPressAction: (id: string, act: string) => void;
  /** The clock a running action counts from. */
  now: Date;
  /** The answer of the last link press, in words, or ''. */
  note: string;
  /** The item an alert or a link focused: its tile is scrolled into view. */
  focus: string | null;
  /** A build mismatch: Lay out again and the links are off; moving still works. */
  off: boolean;
}

/** A press that moves this far is a drag, not a press of the tile. */
const DRAG_FROM = 4;
/** The room beside a lone root tile for its words, No parts yet. */
const NO_PARTS_ROOM = 200;

interface Held {
  id: string;
  pointer: number;
  x: number;
  y: number;
  origin: Place;
  armed: boolean;
}

interface SlotProps {
  id: string;
  place: Place;
  height: number;
  dragging: boolean;
  onHeight: (id: string, height: number) => void;
  onElement: (id: string, element: SVGForeignObjectElement | null) => void;
  handlers: {
    onPointerDown: (event: PointerEvent<SVGForeignObjectElement>) => void;
    onKeyDown: (event: KeyboardEvent<SVGForeignObjectElement>) => void;
    onClickCapture: (event: MouseEvent<SVGForeignObjectElement>) => void;
  };
  children: ReactNode;
}

/** One tile's room in the svg: a foreignObject placed by attributes, its height the measured height of what it holds. */
function Slot({ id, place, height, dragging, onHeight, onElement, handlers, children }: SlotProps) {
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = inner.current;
    if (box === null) return undefined;
    const measure = () => {
      if (box.offsetHeight > 0) onHeight(id, box.offsetHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [id, onHeight]);
  return (
    <foreignObject
      ref={(element) => onElement(id, element)}
      data-tile={id}
      x={place.x}
      y={place.y}
      width={TILE_WIDTH}
      height={height}
      className={dragging ? 'overflow-visible cursor-grabbing' : 'overflow-visible'}
      onPointerDown={handlers.onPointerDown}
      onKeyDown={handlers.onKeyDown}
      onClickCapture={handlers.onClickCapture}
    >
      <div ref={inner} data-measure="" className="w-full">
        {children}
      </div>
    </foreignObject>
  );
}

export function Graph({ tiles, moved, onMove, onLayOut, picked, onPick, onOpenLink, onPressAction, now, note, focus, off }: GraphProps) {
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [held, setHeld] = useState<Held | null>(null);
  const holding = useRef<Held | null>(null);
  const swallow = useRef(false);
  const start = useRef({ x: 0, y: 0 });
  const elements = useRef(new Map<string, SVGForeignObjectElement>());
  const shown = useRef<string | null>(null);

  const dragged = held !== null && held.armed ? { [held.id]: { x: held.x, y: held.y } } : {};
  const { places, width, height } = useMemo(() => layout(tiles, heights, { ...moved, ...dragged }), [tiles, heights, moved, held]);
  const edges = useMemo(() => edgesOf(tiles), [tiles]);

  const onHeight = useCallback((id: string, next: number) => setHeights((all) => (all[id] === next ? all : { ...all, [id]: next })), []);
  const onElement = useCallback((id: string, element: SVGForeignObjectElement | null) => {
    if (element === null) elements.current.delete(id);
    else elements.current.set(id, element);
  }, []);

  useEffect(() => {
    if (focus === null) {
      shown.current = null;
      return;
    }
    if (focus === shown.current) return;
    shown.current = focus;
    elements.current.get(focus)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [focus]);

  const idOf = (event: { currentTarget: SVGForeignObjectElement }): string => event.currentTarget.getAttribute('data-tile') ?? '';
  const inFoot = (target: EventTarget): boolean => target instanceof Element && target.closest('[data-foot] button') !== null;

  // While a drag lasts its moves and its release are read on the window, wherever the pointer is: the browser can take the
  // pointer capture of the tile's element away in the middle of a gesture (Electron does, one drag in four), and a drag
  // that ended there was thrown away and the tile snapped back. No capture is taken: it would send the click that ends a
  // plain press to the tile's element and never to the card's button.
  const onMoveNow = useRef(onMove);
  onMoveNow.current = onMove;
  const listening = useRef<(() => void) | null>(null);
  const stop = useCallback(() => {
    listening.current?.();
    listening.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const drop = useCallback(() => {
    const now = holding.current;
    holding.current = null;
    setHeld(null);
    stop();
    if (now === null || !now.armed) return;
    swallow.current = true;
    window.setTimeout(() => {
      swallow.current = false;
    }, 0);
    onMoveNow.current(now.id, { x: now.x, y: now.y });
  }, [stop]);

  const onPointerDown = (event: PointerEvent<SVGForeignObjectElement>) => {
    swallow.current = false;
    if (event.button !== 0 || inFoot(event.target)) return;
    const id = idOf(event);
    const origin = places[id];
    if (origin === undefined) return;
    stop();
    holding.current = { id, pointer: event.pointerId, x: origin.x, y: origin.y, origin, armed: false };
    start.current = { x: event.clientX, y: event.clientY };
    const move = (e: globalThis.PointerEvent) => {
      const now = holding.current;
      if (now === null || e.pointerId !== now.pointer) return;
      const dx = e.clientX - start.current.x;
      const dy = e.clientY - start.current.y;
      if (!now.armed && Math.hypot(dx, dy) < DRAG_FROM) return;
      const next: Held = { ...now, armed: true, x: Math.max(0, Math.round(now.origin.x + dx)), y: Math.max(0, Math.round(now.origin.y + dy)) };
      holding.current = next;
      setHeld(next);
    };
    const end = (e: globalThis.PointerEvent) => {
      if (holding.current !== null && e.pointerId === holding.current.pointer) drop();
    };
    const noSelect = (e: Event) => e.preventDefault();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('selectstart', noSelect);
    listening.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('selectstart', noSelect);
    };
  };
  const onClickCapture = (event: MouseEvent<SVGForeignObjectElement>) => {
    if (!swallow.current) return;
    swallow.current = false;
    event.preventDefault();
    event.stopPropagation();
  };
  const onKeyDown = (event: KeyboardEvent<SVGForeignObjectElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || inFoot(event.target)) return;
    const id = idOf(event);
    const here = places[id];
    if (here === undefined) return;
    const next = nudge(here, event.key, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    if (next.x !== here.x || next.y !== here.y) onMove(id, next);
  };
  const handlers = { onPointerDown, onKeyDown, onClickCapture };

  const alone = tiles.length === 1;
  return (
    <div className="flex flex-col gap-md">
      <div className="flex flex-wrap items-center gap-sm">
        <span className="text-legal text-ink-secondary">Dashed line: depends on</span>
        <Button small label="Lay out again" onPress={onLayOut} off={off} />
        {note === '' ? null : <p className="m-0 break-words text-ui-sm text-ink-secondary">{note}</p>}
      </div>
      <div className="flex items-start gap-md">
        <svg data-graph="" role="group" aria-label="Graph" width={alone ? width + NO_PARTS_ROOM : width} height={height} className="block shrink-0">
          <g className="text-ink-secondary" fill="none" stroke="currentColor" strokeWidth="1.5">
            {edges.map((edge) => {
              const from = places[edge.from];
              const to = places[edge.to];
              if (from === undefined || to === undefined) return null;
              return (
                <path
                  key={`${edge.kind}-${edge.from}-${edge.to}`}
                  data-line={edge.kind}
                  data-from={edge.from}
                  data-to={edge.to}
                  d={path({ ...from, height: heights[edge.from] ?? GUESS_HEIGHT }, { ...to, height: heights[edge.to] ?? GUESS_HEIGHT })}
                  strokeDasharray={edge.kind === 'depends' ? '6 4' : undefined}
                />
              );
            })}
          </g>
          {alone ? (
            <foreignObject x={width - GAP / 2} y={(places[tiles[0]?.id ?? '']?.y ?? GAP) + 8} width={NO_PARTS_ROOM - GAP / 2} height={24} className="overflow-visible">
              <p className="m-0 break-words text-ui-sm text-ink-secondary">No parts yet.</p>
            </foreignObject>
          ) : null}
          {tiles.map((t) => (
            <Slot key={t.id} id={t.id} place={places[t.id] ?? { x: 0, y: 0 }} height={heights[t.id] ?? GUESS_HEIGHT} dragging={held !== null && held.armed && held.id === t.id} onHeight={onHeight} onElement={onElement} handlers={handlers}>
              <Tile
                kind={t.kind}
                code={t.code}
                status={t.status}
                name={t.name}
                badges={t.badges}
                waits={t.waits}
                description={t.description}
                dependsOn={t.dependsOn}
                workers={t.workers}
                links={t.links}
                actions={t.actions}
                problem={t.problem}
                picked={t.id === picked}
                onPick={() => onPick(t.id)}
                onOpenLink={(index) => onOpenLink(t.id, index)}
                onPressAction={(act) => onPressAction(t.id, act)}
                now={now}
                off={off}
              />
            </Slot>
          ))}
        </svg>
      </div>
    </div>
  );
}
