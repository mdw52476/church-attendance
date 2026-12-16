// Drag to reorder, with a mouse or a finger. Lists are marked data-drag-list and rows data-drag-item;
// the part you grab gets handle(id, label). Arrow keys on a handle move the row too.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';

export interface DropTarget {
  list: string;
  before: string | null;
}
interface Drag {
  id: string;
  label: string;
  x: number;
  y: number;
  target: DropTarget | null;
}

function targetAt(x: number, y: number, id: string): DropTarget | null {
  const list = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drag-list]');
  if (!list) return null;
  const rows = [...list.querySelectorAll<HTMLElement>('[data-drag-item]')].filter((r) => r.dataset.dragItem !== id);
  const before = rows.find((r) => {
    const b = r.getBoundingClientRect();
    return y < b.top + b.height / 2;
  });
  return { list: list.dataset.dragList!, before: before?.dataset.dragItem ?? null };
}

export function useDrag(onDrop: (id: string, to: DropTarget) => void, onStep?: (id: string, by: -1 | 1) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  const step = useRef(onStep);
  step.current = onStep;
  const cleanup = useRef<() => void>();
  useEffect(() => () => cleanup.current?.(), []);

  const handle = useCallback(
    (id: string, label: string) => ({
      onPointerDown: (e: RPointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        cleanup.current?.();
        const el = e.currentTarget as HTMLElement;
        el.focus({ preventScroll: true });
        const sx = e.clientX;
        const sy = e.clientY;
        const scroller = document.querySelector<HTMLElement>('[data-drag-scroll]');
        let cur: Drag | null = null;
        let at = { x: sx, y: sy };
        const update = () => {
          cur = { id, label, ...at, target: targetAt(at.x, at.y, id) };
          setDrag(cur);
        };
        // keep scrolling while held near an edge
        const edge = window.setInterval(() => {
          if (!cur) return;
          const dy = at.y < 100 ? -12 : at.y > window.innerHeight - 100 ? 12 : 0;
          if (dy) window.scrollBy(0, dy);
          let dx = 0;
          if (scroller) {
            const b = scroller.getBoundingClientRect();
            dx = at.x < b.left + 40 ? -14 : at.x > b.right - 40 ? 14 : 0;
            if (dx) scroller.scrollLeft += dx;
          }
          if (dy || dx) update();
        }, 16);
        const move = (ev: PointerEvent) => {
          at = { x: ev.clientX, y: ev.clientY };
          if (!cur && Math.hypot(at.x - sx, at.y - sy) < 5) return;
          update();
        };
        const stop = () => {
          window.clearInterval(edge);
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', stop);
          window.removeEventListener('keydown', esc);
          document.body.classList.remove('dragging');
          cleanup.current = undefined;
          setDrag(null);
        };
        const up = () => {
          const done = cur;
          stop();
          if (done?.target) drop.current(id, done.target);
        };
        const esc = (ev: globalThis.KeyboardEvent) => {
          if (ev.key === 'Escape') stop();
        };
        cleanup.current = stop;
        document.body.classList.add('dragging');
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', stop);
        window.addEventListener('keydown', esc);
      },
      onKeyDown: (e: KeyboardEvent) => {
        if (!step.current || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        step.current(id, e.key === 'ArrowUp' ? -1 : 1);
      },
    }),
    [],
  );

  /** Classes showing where it will land. */
  const rowClass = (id: string) => `${drag?.id === id ? 'is-dragging' : ''} ${drag?.target?.before === id ? 'drop-before' : ''}`;
  const listClass = (list: string) => (drag?.target?.list === list ? (drag.target.before ? 'drop-in' : 'drop-in drop-end') : '');
  const ghost = drag && (
    <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y - 14 }}>
      {drag.label}
    </div>
  );
  return { handle, rowClass, listClass, ghost };
}
