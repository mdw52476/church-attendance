// Small building blocks shared by the Staff Meetings pages.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { holdUpdates } from '../update';
import { Icon } from '../components/ui';

/** A text box that saves by itself (when you pause typing or leave the box). It isn't overwritten by
 *  the background refresh while you're typing in it. */
export function AutoText({ value, onSave, placeholder, rows = 2, className = '' }: { value: string; onSave: (v: string) => void; placeholder?: string; rows?: number; className?: string }) {
  const [v, setV] = useState(value);
  const vRef = useRef(v);
  vRef.current = v;
  const focused = useRef(false);
  const dirty = useRef(false);
  const timer = useRef<number>();
  const el = useRef<HTMLTextAreaElement>(null);
  const key = 'autotext-' + useId();
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  useEffect(() => {
    if (!focused.current && !dirty.current) setV(value);
  }, [value]);

  useEffect(() => {
    const t = el.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 2 + 'px';
  }, [v]);

  const flush = () => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    holdUpdates(key, false);
    saveRef.current(vRef.current);
  };
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <textarea
      ref={el}
      className={`autotext ${className}`}
      rows={rows}
      value={v}
      placeholder={placeholder}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        flush();
      }}
      onChange={(e) => {
        setV(e.target.value);
        dirty.current = true;
        holdUpdates(key, true);
        clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, 1500);
      }}
    />
  );
}

/** A one-line box (e.g. a schedule cell) that saves when you leave it or press Enter. */
export function CellInput({ value, onSave, placeholder, type = 'text', className = '' }: { value: string; onSave: (v: string) => void; placeholder?: string; type?: string; className?: string }) {
  const [v, setV] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setV(value);
  }, [value]);
  const commit = () => {
    if (v.trim() !== value) onSave(v.trim());
  };
  return (
    <input
      className={`cell-input ${className}`}
      type={type}
      value={v}
      placeholder={placeholder}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onChange={(e) => {
        setV(e.target.value);
        if (type === 'date') onSave(e.target.value);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

/** A collapsible agenda section. Open/closed is remembered on this device. */
export function Section({ id, title, extra, forceOpen, children }: { id: string; title: ReactNode; extra?: ReactNode; forceOpen?: boolean; children: ReactNode }) {
  const k = 'ca.staffSection.' + id;
  const [stored, setOpen] = useState(() => localStorage.getItem(k) !== 'closed');
  const open = forceOpen || stored;
  return (
    <section className={`card agenda-section ${open ? 'open' : ''}`}>
      <div className="agenda-head">
        <button
          className="agenda-toggle"
          aria-expanded={open}
          disabled={forceOpen}
          onClick={() => {
            setOpen(!open);
            localStorage.setItem(k, open ? 'closed' : 'open');
          }}
        >
          <span className="chev">
            <Icon name="chevron" size={18} />
          </span>
          <h3>{title}</h3>
        </button>
        {extra}
      </div>
      {open && <div className="agenda-body">{children}</div>}
    </section>
  );
}
