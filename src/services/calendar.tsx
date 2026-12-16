// Month calendar beside the plans list: a dot on each day that has a plan.
import { useState } from 'react';
import { Icon } from '../components/ui';
import { addDays, addMonths, fmtDate, parseDate, todayStr } from '../util';
import { useSched } from '../sched/store';
import { useSvc, useUi } from './store';
import type { Plan } from './schema';
import { datedPlans, fmtClock, planTitle, typeName } from './logic';

const monthStart = (d: string) => d.slice(0, 8) + '01';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function PlanCalendar({ onAdd }: { onAdd: (date: string) => void }) {
  const { db } = useSvc();
  const { db: sched } = useSched();
  const { canEdit, navigate } = useUi();
  const today = todayStr();
  const [month, setMonth] = useState(() => monthStart(today));
  const [day, setDay] = useState(''); // a day with more than one plan, to choose between them
  const [open, setOpen] = useState(false); // phones only; always shown on wider screens
  const byDate = new Map<string, Plan[]>();
  for (const p of datedPlans(db)) byDate.set(p.date, [...(byDate.get(p.date) ?? []), p]);
  const go = (m: string) => {
    setMonth(m);
    setDay('');
  };
  const openPlan = (p: Plan) => navigate('/services/plan?id=' + p.id);
  const name = (p: Plan) => planTitle(sched, p) || typeName(db, p);
  const first = addDays(month, -parseDate(month).getDay());
  const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const listed = [...byDate.values()].flat().filter((p) => (day ? p.date === day : monthStart(p.date) === month));

  return (
    <div className={`card plan-cal ${open ? 'open' : ''}`}>
      <button className="cal-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="calendar" size={18} /> Calendar
        <span className="spacer" />
        <Icon name="chevron" size={18} />
      </button>
      <div className="cal-body">
        <div className="cal-head">
          <h3 aria-live="polite">{fmtDate(month, { month: 'long', year: 'numeric' })}</h3>
          <button className="icon-btn sm flip" aria-label="Previous month" onClick={() => go(addMonths(month, -1))}>
            <Icon name="chevron" size={18} />
          </button>
          <button className="btn sm" disabled={month === monthStart(today) && !day} onClick={() => go(monthStart(today))}>
            Today
          </button>
          <button className="icon-btn sm" aria-label="Next month" onClick={() => go(addMonths(month, 1))}>
            <Icon name="chevron" size={18} />
          </button>
        </div>
        <div className="cal-grid">
          {DAYS.map((d) => (
            <span key={d} className="cal-dow" aria-hidden="true">
              {d}
            </span>
          ))}
          {cells.map((d) => {
            const plans = byDate.get(d) ?? [];
            const label = fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' });
            const what = plans.map(name).join(', ');
            return (
              <button
                key={d}
                className={`cal-day ${monthStart(d) === month ? '' : 'other'} ${d === today ? 'today' : ''} ${plans.length ? 'has' : ''} ${d === day ? 'on' : ''}`}
                aria-label={`${label}: ${what || (canEdit ? 'no plan, add one' : 'no plan')}`}
                aria-current={d === today ? 'date' : undefined}
                title={what || (canEdit ? 'Add a plan' : undefined)}
                disabled={!plans.length && !canEdit}
                onClick={() => {
                  if (plans.length === 1) openPlan(plans[0]);
                  else if (!plans.length) onAdd(d);
                  else {
                    setMonth(monthStart(d));
                    setDay(d === day ? '' : d);
                  }
                }}
              >
                {parseDate(d).getDate()}
                <span className="cal-dots">
                  {plans.slice(0, 3).map((p) => (
                    <i key={p.id} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <ul className="cal-list">
          {listed.map((p) => (
            <li key={p.id}>
              <button className={p.date < today ? 'past' : ''} onClick={() => openPlan(p)}>
                <span>
                  <b>{name(p)}</b>
                  <small>{[fmtDate(p.date, { weekday: 'short', month: 'short', day: 'numeric' }), name(p) !== typeName(db, p) && typeName(db, p)].filter(Boolean).join(' · ')}</small>
                </span>
                <small>{fmtClock(p.time)}</small>
              </button>
            </li>
          ))}
        </ul>
        {!listed.length && <p className="muted small cal-none">No plans this month.</p>}
      </div>
    </div>
  );
}
