// Plans: the list of services, and one plan's page (order of service, teams, times, printing).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Empty, Icon, Segmented } from '../components/ui';
import { addDays, fmtDate, nowIso, todayStr, uid } from '../util';
import { usePerms, useSched } from '../sched/store';
import { canEdit as canSchedule, sundayOnOrAfter, warningsFor } from '../sched/logic';
import { ConfirmMark, Needed, neededIn } from '../sched/status';
import { useSvc, useUi } from './store';
import { useDrag } from './dnd';
import { PlanCalendar } from './calendar';
import { KINDS, NOTE_COLS, type Item, type ItemKind, type Plan, type PlanTime } from './schema';
import { CopyInto, DeletePlan, ItemEditor, NewPlan, PlanDetails, SongLinks, TimeEditor, niceDate } from './editors';
import { copyContents, datedPlans, fmtClock, fmtLength, itemsOf, newItem, planTitle, safeUrl, servingOn, songOf, sortBefore, splitIds, timeDay, timesOf, timing, typeName } from './logic';

const longDate = (d: string) => fmtDate(d, { month: 'long', day: 'numeric', year: 'numeric' });
const dayDate = (d: string) => fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' });

// ---------------- list ----------------

export function PlansList() {
  const { db } = useSvc();
  const { db: sched } = useSched();
  const { canEdit, navigate } = useUi();
  const [adding, setAdding] = useState<string | null>(null);
  const [more, setMore] = useState(12);
  const today = todayStr();
  const plans = datedPlans(db);
  const upcoming = plans.filter((p) => p.date >= today);
  const past = plans.filter((p) => p.date < today).reverse();
  // Sundays in the next 8 weeks with nothing planned yet
  const have = new Set(upcoming.map((p) => p.date));
  const open = canEdit ? Array.from({ length: 8 }, (_, i) => addDays(sundayOnOrAfter(today), i * 7)).filter((d) => !have.has(d)) : [];
  const rows = [...upcoming.map((p) => ({ date: p.date, plan: p as Plan | null })), ...open.map((date) => ({ date, plan: null }))].sort((a, b) => a.date.localeCompare(b.date));
  const row = (p: Plan) => {
    const items = itemsOf(db, p.id);
    const songs = items.filter((i) => i.kind === 'song').map((i) => songOf(db, i)?.title ?? i.title);
    const title = planTitle(sched, p);
    return (
      <li key={p.id}>
        <button className="plan-row" onClick={() => navigate('/services/plan?id=' + p.id)}>
          <span className="plan-date">
            <b>{fmtDate(p.date, { month: 'short', day: 'numeric' })}</b>
            <small>{fmtDate(p.date, { weekday: 'short' })}</small>
          </span>
          <span className="plan-what">
            <b>{title || typeName(db, p)}</b>
            <span className="muted small">{[title && title !== typeName(db, p) && typeName(db, p), fmtClock(p.time), p.series].filter(Boolean).join(' · ')}</span>
            {songs.length > 0 && <span className="plan-songs small">{songs.join(' · ')}</span>}
          </span>
          <Icon name="chevron" size={18} />
        </button>
      </li>
    );
  };
  return (
    <div className="page svc-page plans-page">
      <div className="page-head">
        <h1>Plans</h1>
        <span className="spacer" />
        {canEdit && (
          <button className="btn primary" onClick={() => setAdding('')}>
            <Icon name="plus" size={18} /> New plan
          </button>
        )}
      </div>
      <div className="plans-cols">
        <PlanCalendar onAdd={setAdding} />
        <div className="plans-main">
          <div className="card plan-card">
            <h3>Upcoming</h3>
            <ul className="plan-list">
              {rows.map((r) =>
                r.plan ? (
                  row(r.plan)
                ) : (
                  <li key={r.date} className="plan-open">
                    <span className="plan-date">
                      <b>{fmtDate(r.date, { month: 'short', day: 'numeric' })}</b>
                      <small>Sun</small>
                    </span>
                    <span className="muted">No plan yet</span>
                    <span className="spacer" />
                    <button className="btn sm" onClick={() => setAdding(r.date)}>
                      Create
                    </button>
                  </li>
                ),
              )}
            </ul>
            {!rows.length && <Empty>No upcoming plans yet.</Empty>}
          </div>
          {past.length > 0 && (
            <div className="card plan-card">
              <h3>Past</h3>
              <ul className="plan-list">{past.slice(0, more).map(row)}</ul>
              {past.length > more && (
                <button className="btn sm ghost" onClick={() => setMore(more + 24)}>
                  Show older plans ({past.length - more})
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {adding !== null && <NewPlan date={adding || undefined} onClose={() => setAdding(null)} />}
    </div>
  );
}

// ---------------- one plan ----------------

export function itemTitle(db: ReturnType<typeof useSvc>['db'], i: Item) {
  return songOf(db, i)?.title ?? (i.title || KINDS.find((k) => k.id === i.kind)!.label);
}
/** "A — Phil Wickham" */
export function songLine(db: ReturnType<typeof useSvc>['db'], i: Item) {
  const s = songOf(db, i);
  return s ? [i.key, s.artist].filter(Boolean).join(' — ') : '';
}

type Tab = 'order' | 'teams';

export function PlanPage({ id }: { id: string }) {
  const { db, save, saveMany } = useSvc();
  const { db: sched } = useSched();
  const { canEdit, navigate, toast } = useUi();
  const plan = db.SvcPlans.find((p) => p.id === id);
  const [tab, setTab] = useState<Tab>('order');
  const [dialog, setDialog] = useState<'' | 'details' | 'copy' | 'delete'>('');
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menu]);
  if (!plan)
    return (
      <div className="page svc-page">
        <Empty>This plan isn't here any more.</Empty>
        <button className="btn" onClick={() => navigate('/services')}>
          All plans
        </button>
      </div>
    );
  const tpl = plan.kind === 'template';
  const plans = datedPlans(db);
  const at = plans.findIndex((p) => p.id === id);
  const title = planTitle(sched, plan);
  const name = tpl ? `the “${plan.title}” template` : `the plan for ${niceDate(plan.date)}`;
  const saveAsTemplate = async () => {
    const t: Plan = { ...plan, id: uid('tp'), kind: 'template', date: '', series: '', notes: '', title: `${typeName(db, plan)} (from ${niceDate(plan.date)})`, createdAt: nowIso() };
    const c = copyContents(db, plan.id, t.id);
    await save('SvcPlans', t);
    await saveMany('SvcItems', c.items);
    await saveMany('SvcTimes', c.times);
    toast('Saved as a template. Rename it here if you like.');
    navigate('/services/plan?id=' + t.id);
  };
  return (
    <div className="page svc-page plan-page">
      <div className="no-print">
        <div className="plan-head">
          {tpl ? (
            <button className="icon-btn" aria-label="All templates" onClick={() => navigate('/services/setup')}>
              <Icon name="back" />
            </button>
          ) : (
            <button className="icon-btn" aria-label="Previous plan" disabled={at <= 0} onClick={() => navigate('/services/plan?id=' + plans[at - 1].id)}>
              <Icon name="back" />
            </button>
          )}
          <div className="plan-title">
            <span className="muted small">{[tpl ? 'Template' : typeName(db, plan), !tpl && plan.series, fmtClock(plan.time)].filter(Boolean).join(' · ')}</span>
            <h1>{tpl ? plan.title : dayDate(plan.date)}</h1>
            {!tpl && title && title !== typeName(db, plan) && <span className="plan-topic">{title}</span>}
          </div>
          {!tpl && (
            <button className="icon-btn" aria-label="Next plan" disabled={at >= plans.length - 1} onClick={() => navigate('/services/plan?id=' + plans[at + 1].id)}>
              <Icon name="chevron" />
            </button>
          )}
          <span className="spacer" />
          <button className="btn sm" onClick={() => window.print()}>
            <Icon name="printer" size={16} /> Print
          </button>
          {canEdit && (
            <>
              <button className="btn sm" onClick={() => setDialog('details')}>
                <Icon name="edit" size={16} /> Details
              </button>
              <div className="part-switch">
                <button
                  className="btn sm"
                  aria-haspopup="menu"
                  aria-expanded={menu}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenu(!menu);
                  }}
                >
                  More ▾
                </button>
                {menu && (
                  <div className="part-menu right" role="menu">
                    <button role="menuitem" onClick={() => setDialog('copy')}>
                      Add items from a template or plan
                    </button>
                    {!tpl && (
                      <button role="menuitem" onClick={saveAsTemplate}>
                        Save as a template
                      </button>
                    )}
                    <button role="menuitem" className="danger-text" onClick={() => setDialog('delete')}>
                      Delete {tpl ? 'template' : 'plan'}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        {plan.notes && <p className="plan-notes">{plan.notes}</p>}
        {!tpl && (
          <div className="plan-tabs">
            <Segmented value={tab} options={[{ id: 'order', label: 'Order' }, { id: 'teams', label: 'Teams & times' }]} onChange={setTab} />
          </div>
        )}
        <div className={`plan-cols show-${tpl ? 'order' : tab}`}>
          <aside className="plan-side">
            <Times plan={plan} />
            {!tpl && <Teams plan={plan} />}
          </aside>
          <Order plan={plan} />
        </div>
      </div>
      <PlanPrint plan={plan} />
      {dialog === 'details' && <PlanDetails plan={plan} onClose={() => setDialog('')} />}
      {dialog === 'copy' && <CopyInto plan={plan} onClose={() => setDialog('')} />}
      {dialog === 'delete' && <DeletePlan plan={plan} name={name} onClose={() => setDialog('')} onDone={() => navigate(tpl ? '/services/setup' : '/services')} />}
    </div>
  );
}

function Times({ plan }: { plan: Plan }) {
  const { db } = useSvc();
  const { db: sched } = useSched();
  const { canEdit } = useUi();
  const [edit, setEdit] = useState<{ t: PlanTime; isNew: boolean } | null>(null);
  const times = timesOf(db, plan.id);
  const needed = (t: PlanTime) => splitIds(t.teams).map((id) => sched.SchedTeams.find((x) => x.id === id)?.name).filter(Boolean).join(', ') || 'Everyone';
  const body = (t: PlanTime) => (
    <>
      <span className="time-when">
        <b>{fmtClock(t.time)}</b> {timeDay(plan, t)}
      </span>
      <span>
        {t.label} <span className="muted small">· {needed(t)}</span>
      </span>
    </>
  );
  return (
    <div className="card">
      <div className="card-head">
        <h3>Times</h3>
        {canEdit && (
          <button className="btn sm ghost" onClick={() => setEdit({ t: { id: uid('tm'), planId: plan.id, label: '', offset: 0, time: '', teams: '', updatedBy: '', updatedAt: '' }, isNew: true })}>
            <Icon name="plus" size={16} /> Add
          </button>
        )}
      </div>
      <ul className="time-list">
        {times.map((t) => (
          <li key={t.id}>{canEdit ? <button onClick={() => setEdit({ t, isNew: false })}>{body(t)}</button> : <div>{body(t)}</div>}</li>
        ))}
        {plan.time && (
          <li className="service-time">
            <div>
              <span className="time-when">
                <b>{fmtClock(plan.time)}</b> {plan.date ? fmtDate(plan.date, { weekday: 'short', month: 'numeric', day: 'numeric' }) : 'Service day'}
              </span>
              <span>Service</span>
            </div>
          </li>
        )}
      </ul>
      {!times.length && !plan.time && <p className="muted small">No times yet.</p>}
      {edit && <TimeEditor time={edit.t} isNew={edit.isNew} plan={plan} onClose={() => setEdit(null)} />}
    </div>
  );
}

function Teams({ plan }: { plan: Plan }) {
  const { db: sched } = useSched();
  const { canEdit, navigate } = useUi();
  const perms = usePerms();
  const past = plan.date < todayStr();
  const groups = servingOn(sched, plan.date);
  return (
    <div className="card plan-teams">
      <div className="card-head">
        <h3>Teams</h3>
        {canEdit && (
          <button className="btn sm ghost" onClick={() => navigate('/sched?date=' + plan.date)}>
            Schedule
          </button>
        )}
      </div>
      {groups.map(({ team, spots }) => (
        <div key={team.id} className="plan-team">
          <h4>{team.name}</h4>
          <dl>
            {spots.map(({ pos, people }) => (
              <div key={pos.id}>
                <dt>{pos.name === team.name ? '' : pos.name}</dt>
                <dd>
                  {people.map((a) => {
                    const w = canEdit ? warningsFor(sched, a) : [];
                    return (
                      <span key={a.id} className="serving" title={w.join('\n')}>
                        {a.name}
                        {w.length > 0 && ' ⚠'} <ConfirmMark a={a} editable={canEdit && canSchedule(perms, team.id)} />
                      </span>
                    );
                  })}
                  {past ? (
                    !people.length && <span className="muted">—</span>
                  ) : (
                    <Needed n={neededIn(pos, people.length)} onClick={canEdit ? () => navigate('/sched?date=' + plan.date) : undefined} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {!groups.length && <p className="muted small">No teams set up yet.</p>}
    </div>
  );
}

const COLS_KEY = 'ca.svcNoteCols';

function Order({ plan }: { plan: Plan }) {
  const { db, save } = useSvc();
  const { canEdit } = useUi();
  const items = useMemo(() => itemsOf(db, plan.id), [db, plan.id]);
  const [edit, setEdit] = useState<{ item: Item; isNew: boolean } | null>(null);
  const [notes, setNotes] = useState(() => localStorage.getItem(COLS_KEY) !== 'off');
  const t = timing(items, plan.time);
  const anyLength = t.total > 0;
  const move = (id: string, before: string | null) => {
    const it = items.find((i) => i.id === id);
    if (!it || before === id) return;
    const i = items.indexOf(it);
    if ((items[i + 1]?.id ?? null) === before) return;
    save('SvcItems', { ...it, sort: sortBefore(items, before, id) }, ['sort']);
  };
  const drag = useDrag(
    (id, to) => move(id, to.before),
    (id, by) => {
      const i = items.findIndex((x) => x.id === id);
      if (by < 0 && i > 0) move(id, items[i - 1].id);
      if (by > 0 && i < items.length - 1) move(id, items[i + 2]?.id ?? null);
    },
  );
  const add = (kind: ItemKind) => setEdit({ item: newItem(plan.id, kind, sortBefore(items, null)), isNew: true });
  return (
    <div className={`card order ${notes ? 'with-notes' : ''} ${anyLength ? 'with-length' : ''} ${canEdit ? 'editable' : ''}`}>
      <div className="order-bar">
        <span className="muted small">
          {t.complete ? (
            <>
              Runs {fmtLength(t.total)}
              {t.end && `, ending about ${t.end}`}
            </>
          ) : anyLength ? (
            `${fmtLength(t.total)} timed so far`
          ) : (
            ''
          )}
        </span>
        <span className="spacer" />
        <label className="check small">
          <input
            type="checkbox"
            checked={notes}
            onChange={(e) => {
              setNotes(e.target.checked);
              localStorage.setItem(COLS_KEY, e.target.checked ? 'on' : 'off');
            }}
          />
          Team notes
        </label>
      </div>
      <div className="order-row order-head" aria-hidden="true">
        {canEdit && <span />}
        {anyLength && <span>{t.complete ? 'Start' : 'Length'}</span>}
        <span>Title</span>
        <span>Person</span>
        {notes && NOTE_COLS.map((c) => <span key={c.id}>{c.label.replace('/', '/\u200b')}</span>)}
      </div>
      <div data-drag-list={plan.id} className={`order-list ${drag.listClass(plan.id)}`}>
        {items.map((i) => {
          const name = itemTitle(db, i);
          const song = songOf(db, i);
          const link = safeUrl(i.link);
          return (
            <div key={i.id} data-drag-item={i.id} className={`order-row kind-${i.kind} ${drag.rowClass(i.id)}`}>
              {canEdit && (
                <button className="grip" aria-label={`Move ${name}. Use the up and down arrow keys.`} {...drag.handle(i.id, name)}>
                  <Icon name="grip" size={16} />
                </button>
              )}
              {anyLength && i.kind !== 'header' && (
                <span className="o-len">
                  {t.complete ? (
                    <>
                      {t.starts.get(i.id)}
                      <small>{fmtLength(i.length)}</small>
                    </>
                  ) : (
                    fmtLength(i.length)
                  )}
                </span>
              )}
              <span className="o-title">
                {canEdit ? (
                  <button className="o-name" onClick={() => setEdit({ item: i, isNew: false })}>
                    {i.kind === 'song' && <Icon name="music" size={14} />}
                    {i.kind === 'media' && <Icon name="media" size={14} />}
                    {name}
                  </button>
                ) : (
                  <span className="o-name">
                    {i.kind === 'song' && <Icon name="music" size={14} />}
                    {i.kind === 'media' && <Icon name="media" size={14} />}
                    {name}
                  </span>
                )}
                {song && (
                  <span className="o-song">
                    {songLine(db, i) && <span>{songLine(db, i)}</span>}
                    {song.bpm && <span>{song.bpm} BPM</span>}
                    <SongLinks song={song} />
                  </span>
                )}
                {link && (
                  <span className="song-links">
                    <a href={link} target="_blank" rel="noopener noreferrer">
                      <Icon name="link" size={13} /> Open
                    </a>
                  </span>
                )}
                {i.notes && <span className="o-notes">{i.notes}</span>}
              </span>
              {i.kind !== 'header' && (
                <>
                  <span className="o-person">{i.person}</span>
                  {notes &&
                    NOTE_COLS.map((c) => (
                      <span key={c.id} className="o-col" data-label={c.label}>
                        {i[c.id]}
                      </span>
                    ))}
                </>
              )}
            </div>
          );
        })}
        {!items.length && <Empty>Nothing on this {plan.kind === 'template' ? 'template' : 'plan'} yet.</Empty>}
      </div>
      {canEdit && (
        <div className="order-add">
          {KINDS.map((k) => (
            <button key={k.id} className={`btn sm kind-${k.id}`} onClick={() => add(k.id)}>
              <Icon name="plus" size={16} /> {k.label}
            </button>
          ))}
        </div>
      )}
      {drag.ghost}
      {edit && <ItemEditor item={edit.item} isNew={edit.isNew} plan={plan} onClose={() => setEdit(null)} />}
    </div>
  );
}

// ---------------- printout (laid out like Planning Center's) ----------------

/** Largest text (in points) that keeps the whole plan on one letter page with half-inch margins. */
function fitOnePage(el: HTMLElement) {
  const PAGE_W = 7.5 * 96;
  const PAGE_H = 9.8 * 96; // a little under 10in, since printers round differently
  el.classList.add('measuring');
  el.style.width = PAGE_W + 'px';
  let pt = 10;
  for (; pt > 5.5; pt -= 0.25) {
    el.style.fontSize = pt + 'pt';
    if (el.scrollHeight <= PAGE_H) break;
  }
  el.style.fontSize = pt + 'pt';
  el.style.width = '';
  el.classList.remove('measuring');
}

function PlanPrint({ plan }: { plan: Plan }) {
  const { db } = useSvc();
  const { db: sched } = useSched();
  const items = itemsOf(db, plan.id);
  const t = timing(items, plan.time);
  const title = planTitle(sched, plan);
  const groups = plan.date ? servingOn(sched, plan.date).map((g) => ({ ...g, spots: g.spots.filter((s) => s.people.length) })).filter((g) => g.spots.length) : [];
  const times = timesOf(db, plan.id);
  const cols = 2 + NOTE_COLS.length + (t.total ? 1 : 0);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) fitOnePage(ref.current);
  });
  return (
    <div className="print-only svc-print" ref={ref}>
      <style>{'@page { margin: 0.5in; }'}</style>
      <h1>{plan.kind === 'template' ? plan.title : typeName(db, plan)}</h1>
      {plan.date && (
        <h2>
          {longDate(plan.date)}
          {title && title !== typeName(db, plan) ? ` · ${title}` : ''}
        </h2>
      )}
      {plan.notes && <p className="print-notes">{plan.notes}</p>}
      <table>
        <thead>
          <tr>
            {t.total > 0 && <th>{t.complete ? 'Start' : 'Length'}</th>}
            <th />
            <th>Person</th>
            {NOTE_COLS.map((c) => (
              <th key={c.id}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((i) =>
            i.kind === 'header' ? (
              <tr key={i.id} className="ph">
                <td colSpan={cols}>{i.title}</td>
              </tr>
            ) : (
              <tr key={i.id}>
                {t.total > 0 && <td className="pl">{t.complete ? t.starts.get(i.id) : fmtLength(i.length)}</td>}
                <td>
                  <b>{itemTitle(db, i)}</b>
                  {songLine(db, i) && <span> [ {songLine(db, i)} ]</span>}
                  {i.notes && <div className="pn">{i.notes}</div>}
                </td>
                <td>{i.person}</td>
                {NOTE_COLS.map((c) => (
                  <td key={c.id}>{i[c.id]}</td>
                ))}
              </tr>
            ),
          )}
        </tbody>
      </table>
      {t.complete && (
        <p className="print-total">
          Total {fmtLength(t.total)}
          {t.end && `, ending about ${t.end}`}
        </p>
      )}
      {times.length > 0 && (
        <p>
          <b>Times: </b>
          {times.map((x) => `${x.label} ${timeDay(plan, x)} ${fmtClock(x.time)}`).join(' · ')}
        </p>
      )}
      <div className="print-teams">
      {groups.map((g) => (
        <div key={g.team.id} className="print-team">
          <h3>{g.team.name}</h3>
          <div>
            {g.spots.map((s) => (
              <div key={s.pos.id}>
                {s.pos.name !== g.team.name && <b>{s.pos.name}</b>}
                <span>{s.people.map((a) => a.name).join(', ')}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      </div>
    </div>
  );
}
