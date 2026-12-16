// Matrix: several services side by side, with items you can drag within a week or to another week.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Empty, Icon, Segmented } from '../components/ui';
import { CellInput } from '../staff/parts';
import { fmtDate, todayStr, uid } from '../util';
import { usePerms, useSched } from '../sched/store';
import { canEdit as canSchedule, isSunday, warningsFor } from '../sched/logic';
import { ConfirmMark, Needed, neededIn } from '../sched/status';
import { useSvc, useUi } from './store';
import { useDrag } from './dnd';
import { KINDS, type Item, type ItemKind, type Plan } from './schema';
import { ItemEditor } from './editors';
import { itemTitle, songLine } from './plans';
import { datedPlans, fmtClock, fmtLength, itemsOf, newItem, planTitle, servingOn, sortBefore, timeDay, timesOf, typeName } from './logic';

const KEY = 'ca.svcMatrix';
interface View {
  prev: number;
  next: number;
  type: string;
  teams: boolean;
}
function loadView(): View {
  try {
    return { prev: 1, next: 4, type: '', teams: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { prev: 1, next: 4, type: '', teams: true };
  }
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <span className="stepper">
      <span className="small">{label}</span>
      <button className="icon-btn sm" aria-label={`Fewer ${label.toLowerCase()} plans`} disabled={value <= 0} onClick={() => onChange(value - 1)}>
        <Icon name="minus" size={16} />
      </button>
      <b>{value}</b>
      <button className="icon-btn sm" aria-label={`More ${label.toLowerCase()} plans`} disabled={value >= 12} onClick={() => onChange(value + 1)}>
        <Icon name="plus" size={16} />
      </button>
    </span>
  );
}

/** The scrolling grid, with arrows at its sides that move it one week at a time. */
function SideScroll({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const goal = useRef({ week: 0, time: 0 });
  const [more, setMore] = useState({ left: false, right: false });
  const check = () => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  };
  useEffect(check); // weeks may have been added or taken away
  useEffect(() => {
    const ro = new ResizeObserver(check);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const go = (dir: 1 | -1) => {
    const el = ref.current;
    const week = el?.querySelector('.mx-dates .mx-cell')?.getBoundingClientRect().width;
    if (!el || !week) return;
    // line up with the start of a week, even after a free scroll; clicks made mid-scroll add up
    const last = (el.scrollWidth - el.clientWidth) / week;
    const at = Date.now() - goal.current.time < 500 ? goal.current.week : el.scrollLeft / week;
    const to = Math.max(0, Math.min(last, dir > 0 ? Math.floor(at + 0.05) + 1 : Math.ceil(at - 0.05) - 1));
    goal.current = { week: to, time: Date.now() };
    el.scrollTo({ left: to * week, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  return (
    <div className="mx-wrap">
      <div className="card matrix" data-drag-scroll="" ref={ref} onScroll={check}>
        {children}
      </div>
      <div className="mx-arrows">
        <button className="mx-arrow left" aria-label="Show earlier weeks" disabled={!more.left} onClick={() => go(-1)}>
          <Icon name="chevron" size={22} />
        </button>
        <button className="mx-arrow" aria-label="Show later weeks" disabled={!more.right} onClick={() => go(1)}>
          <Icon name="chevron" size={22} />
        </button>
      </div>
    </div>
  );
}

export function Matrix() {
  const { db, save } = useSvc();
  const { db: sched, save: saveSched } = useSched();
  const { canEdit, navigate, toast } = useUi();
  const perms = usePerms();
  const [view, setViewState] = useState(loadView);
  const [across, setAcross] = useState<'move' | 'copy'>('copy');
  const [edit, setEdit] = useState<{ item: Item; isNew: boolean; plan: Plan } | null>(null);
  const setView = (p: Partial<View>) => {
    const v = { ...view, ...p };
    setViewState(v);
    localStorage.setItem(KEY, JSON.stringify(v));
  };
  const all = datedPlans(db).filter((p) => !view.type || p.typeId === view.type);
  const today = todayStr();
  const past = all.filter((p) => p.date < today);
  const plans = [...(view.prev ? past.slice(-view.prev) : []), ...all.filter((p) => p.date >= today).slice(0, view.next)];
  const orders = useMemo(() => new Map(db.SvcPlans.map((p) => [p.id, itemsOf(db, p.id)])), [db]);
  const serving = new Map(plans.map((p) => [p.id, servingOn(sched, p.date)]));
  // every team/position any of these weeks uses
  const groups = (plans[0] && serving.get(plans[0].id)) || [];
  const usedTypes = db.SvcTypes.filter((t) => t.active);

  const drag = useDrag((id, to) => {
    const plan = plans.find((p) => p.id === to.list);
    if (!plan) return;
    const list = orders.get(plan.id) ?? [];
    const sort = sortBefore(list, to.before, id);
    if (id.startsWith('new:')) return setEdit({ item: newItem(plan.id, id.slice(4) as ItemKind, sort), isNew: true, plan });
    const it = db.SvcItems.find((i) => i.id === id);
    if (!it) return;
    if (it.planId === plan.id) {
      const i = list.findIndex((x) => x.id === id);
      if ((list[i + 1]?.id ?? null) !== to.before) save('SvcItems', { ...it, sort }, ['sort']);
      return;
    }
    const day = fmtDate(plan.date, { month: 'short', day: 'numeric' });
    if (across === 'copy') {
      save('SvcItems', { ...it, id: uid('it'), planId: plan.id, sort });
      toast(`Copied “${itemTitle(db, it)}” to ${day}`);
    } else {
      save('SvcItems', { ...it, planId: plan.id, sort }, ['planId', 'sort']);
      toast(`Moved “${itemTitle(db, it)}” to ${day}`);
    }
  });

  const setTitle = (p: Plan, title: string) => {
    const info = sched.SchedDates.find((d) => d.date === p.date);
    saveSched('SchedDates', info ? { ...info, title } : { id: 'sd_' + p.date, date: p.date, title, notes: '', extra: !isSunday(p.date), updatedBy: '', updatedAt: '' }, info ? ['title'] : undefined);
  };
  const cols = {
    gridTemplateColumns: `var(--matrix-label) repeat(${plans.length}, minmax(var(--matrix-col), 1fr))`,
    width: `calc(var(--matrix-label) + ${plans.length} * var(--matrix-col))`,
  };
  const cells = (cls: string, label: React.ReactNode, cell: (p: Plan) => React.ReactNode, key?: string) => (
    <div className={`mx-row ${cls}`} style={cols} key={key}>
      <div className="mx-label">{label}</div>
      {plans.map((p) => (
        <div key={p.id} className={`mx-cell ${p.date < today ? 'past' : ''}`}>
          {cell(p)}
        </div>
      ))}
    </div>
  );
  return (
    <div className="page svc-page matrix-page">
      <div className="page-head">
        <h1>Matrix</h1>
        <span className="spacer" />
        {usedTypes.length > 1 && (
          <select aria-label="Service" value={view.type} onChange={(e) => setView({ type: e.target.value })}>
            <option value="">All services</option>
            {usedTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        <Stepper label="Previous" value={view.prev} onChange={(prev) => setView({ prev })} />
        <Stepper label="Next" value={view.next} onChange={(next) => setView({ next })} />
      </div>
      {canEdit && (
        <div className="matrix-tools">
          <span className="palette">
            <span className="muted small">Drag onto a week:</span>
            {KINDS.map((k) => (
              <button key={k.id} className={`tile kind-${k.id}`} {...drag.handle('new:' + k.id, k.label)} aria-label={`Drag to add: ${k.label}`}>
                <Icon name="grip" size={14} /> {k.label}
              </button>
            ))}
          </span>
          <span className="spacer" />
          <span className="across">
            <span className="muted small">Dragging to another week</span>
            <Segmented value={across} options={[{ id: 'copy', label: 'Copies' }, { id: 'move', label: 'Moves' }]} onChange={setAcross} />
          </span>
        </div>
      )}
      {!plans.length ? (
        <div className="card">
          <Empty>No plans to show. Create one on the Plans page.</Empty>
        </div>
      ) : (
        <SideScroll>
          {cells('mx-dates', '', (p) => (
            <button className="mx-date" onClick={() => navigate('/services/plan?id=' + p.id)}>
              <small>{typeName(db, p)}</small>
              <b>{fmtDate(p.date, { month: 'long', day: 'numeric', year: 'numeric' })}</b>
            </button>
          ))}
          {cells('', 'Series', (p) => (canEdit ? <CellInput value={p.series} onSave={(series) => save('SvcPlans', { ...p, series }, ['series'])} /> : p.series))}
          {cells('', 'Title', (p) => (canEdit ? <CellInput value={planTitle(sched, p)} onSave={(v) => setTitle(p, v)} /> : planTitle(sched, p)))}
          {cells('', 'Times', (p) => (
            <ul className="mx-times">
              {timesOf(db, p.id).map((t) => (
                <li key={t.id}>
                  {t.label} <span className="muted">{timeDay(p, t)} {fmtClock(t.time)}</span>
                </li>
              ))}
              {p.time && (
                <li>
                  <b>Service</b> {fmtClock(p.time)}
                </li>
              )}
            </ul>
          ))}
          <div className="mx-row mx-order" style={cols}>
            <div className="mx-label">Order</div>
            {plans.map((p) => {
              const items = orders.get(p.id) ?? [];
              return (
                <div key={p.id} data-drag-list={p.id} className={`mx-cell mx-list ${p.date < today ? 'past' : ''} ${drag.listClass(p.id)}`}>
                  {items.map((i) => {
                    const name = itemTitle(db, i);
                    const inner = (
                      <>
                        <span>
                          {name}
                          {songLine(db, i) && <small>{songLine(db, i)}</small>}
                        </span>
                        {i.length > 0 && <small className="mx-len">{fmtLength(i.length)}</small>}
                      </>
                    );
                    return (
                      <div key={i.id} data-drag-item={i.id} className={`mx-item kind-${i.kind} ${drag.rowClass(i.id)}`}>
                        {canEdit && (
                          <span className="grip" {...drag.handle(i.id, name)} aria-hidden="true">
                            <Icon name="grip" size={14} />
                          </span>
                        )}
                        {canEdit ? (
                          <button onClick={() => setEdit({ item: i, isNew: false, plan: p })}>{inner}</button>
                        ) : (
                          <div className="mx-static">{inner}</div>
                        )}
                      </div>
                    );
                  })}
                  {!items.length && <p className="muted small">Nothing planned yet</p>}
                </div>
              );
            })}
          </div>
          <div className="mx-row mx-section" style={cols}>
            <div className="mx-label">
              <button className="link" aria-expanded={view.teams} onClick={() => setView({ teams: !view.teams })}>
                Teams {view.teams ? '▾' : '▸'}
              </button>
            </div>
          </div>
          {view.teams &&
            groups.flatMap((g) =>
              g.spots.map((s, n) =>
                cells(
                  n === 0 ? 'mx-team-start' : '',
                  <>
                    {n === 0 && <b>{g.team.name}</b>}
                    {s.pos.name !== g.team.name && <span>{s.pos.name}</span>}
                  </>,
                  (p) => {
                    const people = serving.get(p.id)?.find((x) => x.team.id === g.team.id)?.spots.find((x) => x.pos.id === s.pos.id)?.people ?? [];
                    return (
                      <>
                        {people.map((a) => {
                          const w = canEdit && p.date >= today ? warningsFor(sched, a) : [];
                          return (
                            <span key={a.id} className="mx-name" title={w.join('\n')}>
                              {a.name}
                              {w.length > 0 && ' ⚠'} <ConfirmMark a={a} editable={canEdit && canSchedule(perms, g.team.id)} />
                            </span>
                          );
                        })}
                        {p.date >= today && <Needed n={neededIn(s.pos, people.length)} onClick={canEdit ? () => navigate('/sched?date=' + p.date) : undefined} />}
                      </>
                    );
                  },
                  s.pos.id,
                ),
              ),
            )}
        </SideScroll>
      )}
      {drag.ghost}
      {edit && <ItemEditor item={edit.item} isNew={edit.isNew} plan={edit.plan} onClose={() => setEdit(null)} />}
    </div>
  );
}
