// Scheduler screens: one Sunday at a time, a team's weeks, a person's schedule, and setup.
import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../data/store';
import { getRole, isServerMode } from '../data/googleAuth';
import { Confirm, Empty, FilterChip, Icon, Modal, SearchBox } from '../components/ui';
import { CellInput } from '../staff/parts';
import { addDays, displayName, matchesSearch, nowIso, todayStr, uid } from '../util';
import { useSched, usePerms } from './store';
import { ConfirmMark, Needed, isConfirmed, neededIn } from './status';
import { DEFAULT_ADMINS, FREQUENCIES, type Assignment, type Coordinator, type Frequency, type Position, type RosterEntry, type Team } from './schema';
import {
  adminNames,
  alsoScheduled,
  assigned,
  awayOn,
  awayText,
  canEdit,
  candidates,
  label,
  longDate,
  newAssignment,
  positionsOf,
  rosterFor,
  rosterPositions,
  serviceDates,
  shortDate,
  suggest,
  sundayOnOrAfter,
  teamsOf,
  teamsOnDate,
  typedKey,
  warningsFor,
} from './logic';

type Nav = (p: string) => void;

export function SchedPage({ path, params, navigate, onSignOut }: { path: string; params: URLSearchParams; navigate: Nav; onSignOut: () => void }) {
  const { configured, ready, error, reload } = useSched();
  if (!configured)
    return (
      <div className="page">
        <div className="card notice">
          <b>The Scheduler isn't connected to the Google Sheet yet.</b>
        </div>
      </div>
    );
  if (error)
    return (
      <div className="page">
        <div className="card notice error-card">
          <b>Couldn't load the Scheduler</b>
          <p>{error}</p>
          <div className="btn-row">
            <button className="btn primary" onClick={() => reload()}>
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  if (!ready) return <div className="splash">Loading the schedule…</div>;
  if (path === '/sched/team') return <TeamView teamId={params.get('team') || ''} navigate={navigate} />;
  if (path === '/sched/people') return <PeopleView navigate={navigate} />;
  if (path === '/sched/setup') return <SetupView onSignOut={onSignOut} />;
  return <SundayView date={params.get('date') || ''} navigate={navigate} />;
}

// ---------------- shared bits ----------------

function useAssign() {
  const { db, save, remove } = useSched();
  const { toast } = useStore();
  return {
    /** Puts someone in a spot (and on the team's roster if they weren't). Warns if they're already serving that day. */
    add: async (date: string, team: Team, pos: Position, key: string, name: string) => {
      const also = alsoScheduled(db, db.SchedAssign, date, key, team.id);
      const a = newAssignment(date, team, pos, key, name);
      const onRoster = db.SchedRoster.find((r) => r.teamId === team.id && r.personKey === key);
      await save('SchedAssign', a);
      if (!onRoster) await save('SchedRoster', { id: uid('ro'), teamId: team.id, personKey: key, name, positions: pos.id, frequency: 'monthly', notes: '', active: true });
      else if (!onRoster.active || (rosterPositions(onRoster).length && !rosterPositions(onRoster).includes(pos.id)))
        await save('SchedRoster', { ...onRoster, active: true, positions: [...rosterPositions(onRoster), pos.id].join('; ') }, ['active', 'positions']);
      if (also.length) toast(`Heads up: ${name} is also scheduled for ${also.join(' and ')} that day.`, 'error');
      else if (!onRoster) toast(`Added ${name} to the ${team.name} roster`);
    },
    drop: (a: Assignment) => remove('SchedAssign', a.id),
  };
}

function Warn({ children }: { children: ReactNode }) {
  return <span className="sched-warn">⚠ {children}</span>;
}

function freqLabel(f: Frequency) {
  return FREQUENCIES.find((x) => x.id === f)?.label ?? '';
}

/** Search the attendance People list. */
function usePeopleSearch(q: string, exclude: Set<string>) {
  const { db } = useStore();
  return useMemo(() => {
    if (q.trim().length < 2) return [];
    return db.People.filter((p) => p.status !== 'deceased' && p.firstName && !exclude.has(p.id) && matchesSearch(p, q.trim()))
      .slice(0, 8)
      .map((p) => ({ key: p.id, name: displayName(p) }));
  }, [db.People, q, exclude]);
}

/** Pick someone for a spot: who's in it now, the team roster (with warnings), or anyone else. */
function SpotEditor({ date, team, pos, onClose }: { date: string; team: Team; pos: Position; onClose: () => void }) {
  const { db } = useSched();
  const { add, drop } = useAssign();
  const [q, setQ] = useState('');
  const now = assigned(db, date, pos.id);
  const full = pos.slots > 0 && now.length >= pos.slots;
  const list = candidates(db, date, team, pos).filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));
  const fits = list.filter((c) => c.fits);
  const others = list.filter((c) => !c.fits);
  const known = new Set([...db.SchedRoster.filter((r) => r.teamId === team.id).map((r) => r.personKey), ...now.map((a) => a.personKey)]);
  const found = usePeopleSearch(q, known);
  const typed = q.trim();
  const pick = async (key: string, name: string) => {
    await add(date, team, pos, key, name);
    setQ('');
    if (pos.slots > 0 && now.length + 1 >= pos.slots) onClose();
  };
  const row = (c: ReturnType<typeof candidates>[number]) => (
    <li key={c.key}>
      <button className="pick-row" onClick={() => pick(c.key, c.name)}>
        <span className="pick-name">{c.name}</span>
        <span className="pick-meta">
          {c.also.map((x) => (
            <Warn key={x}>Already scheduled for {x}</Warn>
          ))}
          {c.away && <span className="sched-away">{c.away}</span>}
          <span className="muted">
            {c.last ? `Last served ${shortDate(c.last)}` : 'Not served yet'}
            {c.roster ? ` · ${freqLabel(c.roster.frequency)}` : ''}
          </span>
        </span>
      </button>
    </li>
  );
  return (
    <Modal title={`${label(db, { teamId: team.id, positionId: pos.id })} · ${shortDate(date)}`} onClose={onClose}>
      {now.length > 0 && (
        <div className="field">
          <span>Scheduled</span>
          <ul className="spot-now">
            {now.map((a) => (
              <li key={a.id}>
                <b>{a.name}</b>
                <ConfirmMark a={a} editable />
                {warningsFor(db, a).map((w) => (
                  <Warn key={w}>{w}</Warn>
                ))}
                <span className="spacer" />
                <button className="btn sm ghost" onClick={() => drop(a)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {full ? (
        <p className="muted small">This spot is full ({pos.slots} needed). Remove someone to change it.</p>
      ) : (
        <>
          <SearchBox value={q} onChange={setQ} placeholder="Search or type a name" />
          {fits.length > 0 && (
            <>
              <h4 className="sub">{team.name} roster</h4>
              <ul className="pick-list">{fits.map(row)}</ul>
            </>
          )}
          {others.length > 0 && (
            <>
              <h4 className="sub">Also on the {team.name} roster</h4>
              <ul className="pick-list">{others.map(row)}</ul>
            </>
          )}
          {!fits.length && !others.length && !q && <p className="muted small">Nobody is on the {team.name} roster yet. Search for someone; they'll be added to the roster.</p>}
          {found.length > 0 && (
            <>
              <h4 className="sub">From the People list</h4>
              <ul className="pick-list">
                {found.map((p) => {
                  const also = alsoScheduled(db, db.SchedAssign, date, p.key, team.id);
                  const w = awayOn(db, p.key, date);
                  return (
                    <li key={p.key}>
                      <button className="pick-row" onClick={() => pick(p.key, p.name)}>
                        <span className="pick-name">{p.name}</span>
                        <span className="pick-meta">
                          {also.map((x) => (
                            <Warn key={x}>Already scheduled for {x}</Warn>
                          ))}
                          {w && <span className="sched-away">{awayText(w)}</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {typed && !list.some((c) => c.name.toLowerCase() === typed.toLowerCase()) && !found.some((p) => p.name.toLowerCase() === typed.toLowerCase()) && (
            <button className="btn sm" style={{ marginTop: 10 }} onClick={() => pick(typedKey(typed), typed)}>
              <Icon name="plus" size={16} /> Add “{typed}”
            </button>
          )}
        </>
      )}
    </Modal>
  );
}

function Spot({ date, team, pos, editable, onOpen }: { date: string; team: Team; pos: Position; editable: boolean; onOpen: () => void }) {
  const { db } = useSched();
  const list = assigned(db, date, pos.id);
  const open = date < todayStr() ? 0 : neededIn(pos, list.length);
  return (
    <div className="spot">
      {list.map((a) => {
        const w = warningsFor(db, a);
        return (
          <span key={a.id} className="spot-person">
            <span className={`spot-name ${w.length ? 'warn' : ''}`} title={w.join('\n')}>
              {a.name}
              {w.length > 0 && <small>⚠ {w.join(' · ')}</small>}
            </span>
            <ConfirmMark a={a} editable={editable} />
          </span>
        );
      })}
      <Needed n={open} onClick={editable ? onOpen : undefined} />
      {editable && (open <= 0 || list.length > 0) && (
        <button className="spot-add" onClick={onOpen}>
          {list.length ? 'Change' : '+ Add'}
        </button>
      )}
    </div>
  );
}

// ---------------- one Sunday ----------------

function SundayView({ date: asked, navigate }: { date: string; navigate: Nav }) {
  const { db, save } = useSched();
  const perms = usePerms();
  const today = todayStr();
  const dates = serviceDates(db, addDays(today, -56), 40);
  const date = asked || sundayOnOrAfter(today);
  const i = dates.indexOf(date);
  const prev = i > 0 ? dates[i - 1] : addDays(date, -7);
  const next = i >= 0 && i < dates.length - 1 ? dates[i + 1] : addDays(date, 7);
  const info = db.SchedDates.find((d) => d.date === date);
  const teams = teamsOnDate(db, date);
  const [spot, setSpot] = useState<{ team: Team; pos: Position } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  let filled = 0;
  let need = 0;
  let waiting = 0;
  for (const t of teams)
    for (const p of positionsOf(db, t.id)) {
      const on = assigned(db, date, p.id);
      const n = on.length;
      waiting += on.filter((a) => !isConfirmed(a)).length;
      const want = p.slots > 0 ? p.slots : 1;
      need += want;
      filled += Math.min(n, want);
    }
  const setTitle = (title: string) =>
    save('SchedDates', info ? { ...info, title } : { id: 'sd_' + date, date, title, notes: '', extra: false, updatedBy: '', updatedAt: '' }, info ? ['title'] : undefined);
  const editableTeams = teams.filter((t) => canEdit(perms, t.id));
  return (
    <div className="page sched-page">
      <div className="sched-head">
        <button className="icon-btn" aria-label="Previous date" onClick={() => navigate('/sched?date=' + prev)}>
          <Icon name="back" />
        </button>
        <div className="sched-title">
          <h1>{longDate(date)}</h1>
          <span className="muted small">
            {info?.extra ? 'Special service · ' : ''}
            {filled} of {need} spots filled
            {date >= today && filled > 0 && (waiting ? ` · ${waiting} to confirm` : ' · everyone confirmed')}
          </span>
        </div>
        <button className="icon-btn" aria-label="Next date" onClick={() => navigate('/sched?date=' + next)}>
          <Icon name="chevron" />
        </button>
        <span className="spacer" />
        {date !== sundayOnOrAfter(today) && (
          <button className="btn sm ghost" onClick={() => navigate('/sched')}>
            This Sunday
          </button>
        )}
        {editableTeams.length > 0 && (
          <button className="btn sm" onClick={() => setSuggesting(true)}>
            Suggest people
          </button>
        )}
        <button className="btn sm ghost no-print" onClick={() => window.print()} aria-label="Print">
          <Icon name="printer" size={16} />
        </button>
      </div>
      {perms.staff ? (
        <CellInput className="sched-topic" value={info?.title ?? ''} placeholder="Topic or series (e.g. Advent 3)" onSave={setTitle} />
      ) : (
        info?.title && <p className="sched-topic-text">{info.title}</p>
      )}
      <div className="sched-grid">
        {teams.map((t) => {
          const editable = canEdit(perms, t.id);
          return (
            <div key={t.id} className="card sched-team">
              <div className="card-head">
                <h3>
                  {t.name}
                  {t.kind === 'weekly' && <span className="muted small"> · week of {shortDate(date)}</span>}
                </h3>
                <button className="btn sm ghost" onClick={() => navigate('/sched/team?team=' + t.id)}>
                  Weeks
                </button>
              </div>
              {positionsOf(db, t.id).map((p) => (
                <div key={p.id} className="spot-row">
                  <span className="spot-pos">{p.name !== t.name ? p.name : ''}</span>
                  <Spot date={date} team={t} pos={p} editable={editable} onOpen={() => setSpot({ team: t, pos: p })} />
                </div>
              ))}
              {!positionsOf(db, t.id).length && <p className="muted small">No positions yet. Add some in Setup.</p>}
            </div>
          );
        })}
      </div>
      {!teams.length && <Empty>No teams yet.</Empty>}
      {spot && <SpotEditor date={date} team={spot.team} pos={spot.pos} onClose={() => setSpot(null)} />}
      {suggesting && <SuggestModal from={date} teams={editableTeams} onClose={() => setSuggesting(false)} />}
    </div>
  );
}

function SuggestModal({ from, teams, onClose }: { from: string; teams: Team[]; onClose: () => void }) {
  const { db, saveMany } = useSched();
  const { toast } = useStore();
  const [weeks, setWeeks] = useState(1);
  const [ids, setIds] = useState(() => teams.map((t) => t.id));
  const dates = serviceDates(db, from, weeks).filter((d) => d >= from);
  const plan = useMemo(() => suggest(db, dates, ids), [db, dates.join(), ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const byDate = dates.map((d) => [d, plan.filter((a) => a.date === d)] as const).filter(([, l]) => l.length);
  const apply = async () => {
    await saveMany('SchedAssign', plan);
    toast(`Filled ${plan.length} spot${plan.length === 1 ? '' : 's'}`);
    onClose();
  };
  return (
    <Modal
      title="Suggest people"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={apply} disabled={!plan.length}>
            Fill {plan.length} spot{plan.length === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <p className="muted small">
        Fills open spots from each team's roster. It skips anyone who's away, already serving that day, or served more recently than they asked for, and picks whoever has gone longest
        without serving. You can change anything afterward.
      </p>
      <div className="chip-scroll wrap">
        {[1, 4, 8].map((w) => (
          <FilterChip key={w} on={weeks === w} onClick={() => setWeeks(w)}>
            {w === 1 ? 'This date' : `Next ${w} weeks`}
          </FilterChip>
        ))}
      </div>
      <div className="chip-scroll wrap">
        {teams.map((t) => (
          <FilterChip key={t.id} on={ids.includes(t.id)} onClick={() => setIds((x) => (x.includes(t.id) ? x.filter((y) => y !== t.id) : [...x, t.id]))}>
            {t.name}
          </FilterChip>
        ))}
      </div>
      {byDate.length ? (
        byDate.map(([d, list]) => (
          <div key={d} className="suggest-day">
            <b>{shortDate(d)}</b>
            <ul>
              {list.map((a) => (
                <li key={a.id}>
                  {label(db, a)}: {a.name}
                </li>
              ))}
            </ul>
          </div>
        ))
      ) : (
        <p className="muted">Nothing to fill: every open spot either has someone or nobody on the roster is free. Add people to the rosters in Setup.</p>
      )}
    </Modal>
  );
}

// ---------------- one team, many weeks ----------------

function TeamView({ teamId, navigate }: { teamId: string; navigate: Nav }) {
  const { db } = useSched();
  const perms = usePerms();
  const teams = teamsOf(db);
  const team = teams.find((t) => t.id === teamId) ?? teams.find((t) => canEdit(perms, t.id)) ?? teams[0];
  const [spot, setSpot] = useState<{ date: string; pos: Position } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  if (!team) return <Empty>No teams yet.</Empty>;
  const today = todayStr();
  const dates = serviceDates(db, today, 12).filter((d) => team.kind === 'service' || teamsOnDate(db, d).includes(team));
  const pos = positionsOf(db, team.id);
  const editable = canEdit(perms, team.id);
  return (
    <div className="page sched-page">
      <div className="page-head">
        <h1>{team.name}</h1>
        {editable && (
          <button className="btn sm" onClick={() => setSuggesting(true)}>
            Suggest people
          </button>
        )}
      </div>
      <div className="chip-scroll wrap no-print">
        {teams.map((t) => (
          <FilterChip key={t.id} on={t.id === team.id} onClick={() => navigate('/sched/team?team=' + t.id)}>
            {t.name}
          </FilterChip>
        ))}
      </div>
      <div className="card">
        <div className="table-wrap">
          <table className="table compact sched-table">
            <thead>
              <tr>
                <th className="sticky-col">{team.kind === 'weekly' ? 'Week of' : 'Date'}</th>
                {pos.map((p) => (
                  <th key={p.id}>{p.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dates.map((d) => (
                <tr key={d}>
                  <th className="sticky-col">
                    <button className="link" onClick={() => navigate('/sched?date=' + d)}>
                      {shortDate(d)}
                    </button>
                    {db.SchedDates.find((x) => x.date === d)?.title && <span className="muted small"> {db.SchedDates.find((x) => x.date === d)!.title}</span>}
                  </th>
                  {pos.map((p) => (
                    <td key={p.id}>
                      <Spot date={d} team={team} pos={p} editable={editable} onOpen={() => setSpot({ date: d, pos: p })} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {spot && <SpotEditor date={spot.date} team={team} pos={spot.pos} onClose={() => setSpot(null)} />}
      {suggesting && <SuggestModal from={today} teams={[team]} onClose={() => setSuggesting(false)} />}
    </div>
  );
}

// ---------------- people ----------------

function PeopleView({ navigate }: { navigate: Nav }) {
  const { db, save, remove } = useSched();
  const perms = usePerms();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState('');
  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of db.SchedRoster) if (r.active) m.set(r.personKey, r.name);
    for (const a of db.SchedAssign) if (!m.has(a.personKey)) m.set(a.personKey, a.name);
    return [...m.entries()].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [db.SchedRoster, db.SchedAssign]);
  const shown = people.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  const person = people.find((p) => p.key === sel);
  const today = todayStr();
  if (person) {
    const teams = db.SchedRoster.filter((r) => r.personKey === person.key && r.active);
    const mine = db.SchedAssign.filter((a) => a.personKey === person.key && a.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const away = db.SchedAway.filter((w) => w.personKey === person.key && (w.to || w.from) >= today).sort((a, b) => a.from.localeCompare(b.from));
    const canAway = perms.staff || teams.some((r) => canEdit(perms, r.teamId));
    return (
      <div className="page sched-page">
        <div className="page-head">
          <button className="btn sm ghost" onClick={() => setSel('')}>
            <Icon name="back" size={16} /> Everyone
          </button>
        </div>
        <h1>{person.name}</h1>
        <p className="muted">{teams.length ? teams.map((r) => db.SchedTeams.find((t) => t.id === r.teamId)?.name + ` (${freqLabel(r.frequency).toLowerCase()})`).join(' · ') : 'Not on a roster'}</p>
        <div className="card">
          <h3>Coming up</h3>
          {mine.length ? (
            <ul className="plain-list">
              {mine.map((a) => (
                <li key={a.id}>
                  <button className="link" onClick={() => navigate('/sched?date=' + a.date)}>
                    {shortDate(a.date)}
                  </button>{' '}
                  {label(db, a)} <ConfirmMark a={a} editable={canEdit(perms, a.teamId)} />
                  {warningsFor(db, a).map((w) => (
                    <Warn key={w}>{w}</Warn>
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Nothing scheduled.</p>
          )}
        </div>
        <div className="card">
          <h3>Away</h3>
          {away.length ? (
            <ul className="plain-list">
              {away.map((w) => (
                <li key={w.id}>
                  {awayText(w).replace('Away ', '')}
                  {w.note && <span className="muted"> · {w.note}</span>}
                  {canAway && (
                    <button className="icon-btn sm" aria-label="Remove" onClick={() => remove('SchedAway', w.id)}>
                      <Icon name="x" size={16} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No away dates.</p>
          )}
          {canAway && <AddAway onAdd={(from, to, note) => save('SchedAway', { id: uid('aw'), personKey: person.key, name: person.name, from, to, note, updatedBy: '', updatedAt: '' })} />}
        </div>
      </div>
    );
  }
  return (
    <div className="page sched-page">
      <div className="page-head">
        <h1>People</h1>
      </div>
      <SearchBox value={q} onChange={setQ} placeholder="Search volunteers" />
      {shown.length ? (
        <div className="card">
          <ul className="meeting-list">
            {shown.map((p) => {
              const nextUp = db.SchedAssign.filter((a) => a.personKey === p.key && a.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
              const w = awayOn(db, p.key, today);
              return (
                <li key={p.key}>
                  <button onClick={() => setSel(p.key)}>
                    <span className="meeting-text">
                      <b>{p.name}</b>
                      <span className="muted small">
                        {nextUp ? `Next: ${shortDate(nextUp.date)} ${label(db, nextUp)}` : 'Nothing scheduled'}
                        {w ? ` · ${awayText(w)}` : ''}
                      </span>
                    </span>
                    <Icon name="chevron" size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <Empty>People show up here once they're on a team roster (Setup) or scheduled.</Empty>
      )}
    </div>
  );
}

function AddAway({ onAdd }: { onAdd: (from: string, to: string, note: string) => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const ok = from && (!to || to >= from);
  return (
    <div className="inline-add away-add">
      <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Away from" />
      <span className="muted small">to</span>
      <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="Away until" />
      <input value={note} placeholder="Note (optional)" onChange={(e) => setNote(e.target.value)} />
      <button
        className="btn sm primary"
        disabled={!ok}
        onClick={() => {
          onAdd(from, to || from, note.trim());
          setFrom('');
          setTo('');
          setNote('');
        }}
      >
        Add
      </button>
    </div>
  );
}

// ---------------- setup ----------------

function SetupView({ onSignOut }: { onSignOut: () => void }) {
  const { db } = useSched();
  const perms = usePerms();
  const teams = teamsOf(db).filter((t) => canEdit(perms, t.id));
  return (
    <div className="page sched-page">
      <div className="page-head">
        <h1>Setup</h1>
      </div>
      {!perms.staff && (
        <div className="card">
          <p>
            Signed in as <b>{perms.name}</b>. You can schedule {teams.map((t) => t.name).join(', ') || 'no teams yet'}.
          </p>
          <button className="btn" onClick={onSignOut}>
            <Icon name="logout" size={16} /> Sign out
          </button>
        </div>
      )}
      {perms.staff && <SpecialDates />}
      {teams.map((t) => (
        <TeamSetup key={t.id} team={t} />
      ))}
      {perms.admin && <AddTeam />}
      {perms.admin && <Coordinators />}
      {perms.admin && <Admins />}
    </div>
  );
}

function SpecialDates() {
  const { db, save, remove } = useSched();
  const [date, setDate] = useState('');
  const [title, setTitle] = useState('');
  const list = db.SchedDates.filter((d) => d.extra && d.date >= todayStr()).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="card">
      <h3>Special services</h3>
      <p className="muted small">Services that aren't on a Sunday (like Christmas Eve). They show up between Sundays so you can schedule them the same way.</p>
      <ul className="plain-list">
        {list.map((d) => (
          <li key={d.id}>
            <b>{shortDate(d.date)}</b> {d.title}
            <button className="icon-btn sm" aria-label="Remove" onClick={() => remove('SchedDates', d.id)}>
              <Icon name="x" size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="inline-add">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
        <input value={title} placeholder="Name (e.g. Christmas Eve)" onChange={(e) => setTitle(e.target.value)} />
        <button
          className="btn sm primary"
          disabled={!date || !title.trim()}
          onClick={() => {
            save('SchedDates', { id: 'sd_' + date, date, title: title.trim(), notes: '', extra: true, updatedBy: '', updatedAt: '' });
            setDate('');
            setTitle('');
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

const SLOT_OPTIONS = [0, 1, 2, 3, 4, 5, 6];

function TeamSetup({ team }: { team: Team }) {
  const { db, save } = useSched();
  const perms = usePerms();
  const [newPos, setNewPos] = useState('');
  const [hide, setHide] = useState(false);
  const pos = positionsOf(db, team.id);
  const roster = rosterFor(db, team.id);
  const addPos = () => {
    if (!newPos.trim()) return;
    save('SchedPositions', { id: uid('pos'), teamId: team.id, name: newPos.trim(), slots: 1, sort: pos.length ? Math.max(...pos.map((p) => p.sort)) + 1 : 0, active: true });
    setNewPos('');
  };
  return (
    <div className="card team-setup">
      <div className="card-head">
        {perms.admin ? <CellInput className="team-name" value={team.name} onSave={(v) => v && save('SchedTeams', { ...team, name: v }, ['name'])} /> : <h3>{team.name}</h3>}
        <span className="muted small">{team.kind === 'weekly' ? 'Scheduled by week' : 'Scheduled by service'}</span>
        <span className="spacer" />
        {perms.admin && (
          <button className="btn sm ghost" onClick={() => setHide(true)}>
            Remove team
          </button>
        )}
      </div>
      <h4 className="sub">Positions</h4>
      <ul className="pos-list">
        {pos.map((p) => (
          <li key={p.id}>
            <CellInput value={p.name} onSave={(v) => v && save('SchedPositions', { ...p, name: v }, ['name'])} />
            <select value={p.slots} onChange={(e) => save('SchedPositions', { ...p, slots: Number(e.target.value) }, ['slots'])} aria-label="How many people">
              {SLOT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'Any number' : `${n} ${n === 1 ? 'person' : 'people'}`}
                </option>
              ))}
            </select>
            <button className="icon-btn sm" aria-label={`Remove ${p.name}`} onClick={() => save('SchedPositions', { ...p, active: false }, ['active'])}>
              <Icon name="x" size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="inline-add">
        <input value={newPos} placeholder="Add a position" onChange={(e) => setNewPos(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addPos()} />
        <button className="btn sm primary" onClick={addPos} disabled={!newPos.trim()}>
          Add position
        </button>
      </div>
      <h4 className="sub">Roster ({roster.length})</h4>
      {roster.length ? (
        <ul className="roster-list">
          {roster.map((r) => (
            <RosterRow key={r.id} r={r} positions={pos} />
          ))}
        </ul>
      ) : (
        <p className="muted small">Nobody yet. Add the people who serve on {team.name}.</p>
      )}
      <AddPerson
        exclude={new Set(roster.map((r) => r.personKey))}
        onAdd={(key, name) => {
          const old = db.SchedRoster.find((r) => r.teamId === team.id && r.personKey === key);
          if (old) save('SchedRoster', { ...old, active: true }, ['active']);
          else save('SchedRoster', { id: uid('ro'), teamId: team.id, personKey: key, name, positions: '', frequency: 'monthly', notes: '', active: true });
        }}
      />
      {hide && (
        <Confirm
          title={`Remove ${team.name}?`}
          message="It disappears from the schedule. Past assignments stay in the sheet."
          confirmLabel="Remove team"
          onConfirm={() => save('SchedTeams', { ...team, active: false }, ['active'])}
          onClose={() => setHide(false)}
        />
      )}
    </div>
  );
}

function RosterRow({ r, positions }: { r: RosterEntry; positions: Position[] }) {
  const { save } = useSched();
  const mine = rosterPositions(r);
  const toggle = (id: string) => {
    const next = mine.includes(id) ? mine.filter((x) => x !== id) : [...mine, id];
    save('SchedRoster', { ...r, positions: next.join('; ') }, ['positions']);
  };
  return (
    <li>
      <b className="roster-name">{r.name}</b>
      {positions.length > 1 && (
        <span className="pill-row">
          {positions.map((p) => (
            <button key={p.id} className={`pill ${mine.includes(p.id) ? 'on' : ''}`} onClick={() => toggle(p.id)}>
              {p.name}
            </button>
          ))}
        </span>
      )}
      <select value={r.frequency} onChange={(e) => save('SchedRoster', { ...r, frequency: e.target.value as Frequency }, ['frequency'])} aria-label="How often">
        {FREQUENCIES.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </select>
      <button className="icon-btn sm" aria-label={`Take ${r.name} off the roster`} onClick={() => save('SchedRoster', { ...r, active: false }, ['active'])}>
        <Icon name="x" size={16} />
      </button>
    </li>
  );
}

/** Find someone in the People list, or type a name. */
function AddPerson({ exclude, onAdd, placeholder = 'Add someone: search or type a name' }: { exclude: Set<string>; onAdd: (key: string, name: string) => void; placeholder?: string }) {
  const [q, setQ] = useState('');
  const found = usePeopleSearch(q, exclude);
  const typed = q.trim();
  return (
    <div className="add-person">
      <input value={q} placeholder={placeholder} onChange={(e) => setQ(e.target.value)} />
      {typed.length >= 2 && (
        <div className="pill-row">
          {found.map((p) => (
            <button
              key={p.key}
              className="pill"
              onClick={() => {
                onAdd(p.key, p.name);
                setQ('');
              }}
            >
              + {p.name}
            </button>
          ))}
          {!found.some((p) => p.name.toLowerCase() === typed.toLowerCase()) && (
            <button
              className="pill add"
              onClick={() => {
                onAdd(typedKey(typed), typed);
                setQ('');
              }}
            >
              + “{typed}”
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AddTeam() {
  const { db, save } = useSched();
  const [name, setName] = useState('');
  const [weekly, setWeekly] = useState(false);
  const add = () => {
    if (!name.trim()) return;
    const id = uid('team');
    save('SchedTeams', { id, name: name.trim(), kind: weekly ? 'weekly' : 'service', sort: db.SchedTeams.length, active: true }).then(() =>
      save('SchedPositions', { id: uid('pos'), teamId: id, name: name.trim(), slots: 1, sort: 0, active: true }),
    );
    setName('');
  };
  return (
    <div className="card">
      <h3>Add a team</h3>
      <div className="inline-add">
        <input value={name} placeholder="Team name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <label className="check-line small">
          <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} /> By week (like cleaning)
        </label>
        <button className="btn sm primary" onClick={add} disabled={!name.trim()}>
          Add team
        </button>
      </div>
    </div>
  );
}

async function makeCode(): Promise<{ code: string; hash: string; hint: string }> {
  if (!isServerMode() || getRole() === 'local') {
    const code = Math.random().toString(36).slice(2, 6).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    return { code, hash: 'demo:' + code, hint: code.slice(-2) };
  }
  const r = await fetch('/api/sched/code', { method: 'POST', credentials: 'same-origin' });
  if (!r.ok) throw new Error(r.status === 403 ? 'Only staff can make coordinator codes.' : "Couldn't make a code. Try again.");
  return r.json();
}

function Coordinators() {
  const { db, save } = useSched();
  const { toast } = useStore();
  const perms = usePerms();
  const teams = teamsOf(db);
  const list = db.SchedCoordinators.filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name));
  const [shown, setShown] = useState<{ name: string; code: string } | null>(null);
  const [removing, setRemoving] = useState<Coordinator | null>(null);
  const issue = async (c: Coordinator, isNew: boolean) => {
    try {
      const k = await makeCode();
      await save('SchedCoordinators', { ...c, codeHash: k.hash, codeHint: k.hint }, isNew ? undefined : ['codeHash', 'codeHint']);
      setShown({ name: c.name, code: k.code });
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const toggleTeam = (c: Coordinator, id: string) => {
    const cur = c.teams.split(';').map((s) => s.trim()).filter(Boolean);
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    save('SchedCoordinators', { ...c, teams: next.join('; ') }, ['teams']);
  };
  return (
    <div className="card">
      <h3>Coordinators</h3>
      <p className="muted small">
        People outside staff who run a team's schedule. Each gets their own sign-in code: they type their name and the code on the sign-in screen. They only see the Scheduler, and can change only
        their own teams. Changes go live right away and show who made them.
      </p>
      {list.length > 0 && (
        <ul className="coord-list">
          {list.map((c) => (
            <li key={c.id}>
              <div className="coord-top">
                <b>{c.name}</b>
                <span className="muted small">{c.codeHash ? `Code ends in ${c.codeHint}` : 'No code yet'}</span>
                <span className="spacer" />
                <button className="btn sm ghost" onClick={() => issue(c, false)}>
                  {c.codeHash ? 'New code' : 'Make code'}
                </button>
                <button className="btn sm ghost" onClick={() => setRemoving(c)}>
                  Remove
                </button>
              </div>
              <div className="pill-row">
                {teams.map((t) => (
                  <button key={t.id} className={`pill ${c.teams.split(';').map((s) => s.trim()).includes(t.id) ? 'on' : ''}`} onClick={() => toggleTeam(c, t.id)}>
                    {t.name}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      <AddPerson
        placeholder="Add a coordinator: search or type a name"
        exclude={new Set(list.map((c) => c.personKey))}
        onAdd={(key, name) =>
          issue({ id: uid('co'), name, personKey: key, teams: '', codeHash: '', codeHint: '', active: true, createdBy: perms.name, createdAt: nowIso() }, true)
        }
      />
      {shown && (
        <Modal
          title={`Code for ${shown.name}`}
          onClose={() => setShown(null)}
          footer={
            <button className="btn primary" onClick={() => setShown(null)}>
              Done
            </button>
          }
        >
          <p className="code-big">{shown.code}</p>
          <p>
            Give this to {shown.name}. They sign in with their name and this code. It's shown only now; if it gets lost, make a new one (the old one stops working).
          </p>
          <p className="muted small">Now pick which teams {shown.name} coordinates.</p>
          {shown.code && !isServerMode() && <p className="muted small">In the demo, codes don't actually sign anyone in.</p>}
        </Modal>
      )}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          message="Their code stops working within a minute, and they're signed out."
          confirmLabel="Remove"
          onConfirm={() => save('SchedCoordinators', { ...removing, active: false, codeHash: '' }, ['active', 'codeHash'])}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

function Admins() {
  const { db, save } = useSched();
  const names = adminNames(db, DEFAULT_ADMINS);
  return (
    <div className="card">
      <h3>Scheduler admins</h3>
      <p className="muted small">Staff who can add teams and authorize coordinators. Separate names with semicolons; a first name matches the name someone signs in with.</p>
      <CellInput value={names.join('; ')} onSave={(v) => v && save('SchedConfig', { id: 'admins', value: v })} />
    </div>
  );
}

/** Read-only view for the staff agenda: the last few Sundays (grayed out), then the coming weeks, one column per duty. */
export function SchedOverview({ from, weeks = 8, past = 4, onOpen }: { from: string; weeks?: number; past?: number; onOpen: (date: string) => void }) {
  const { db, ready, configured } = useSched();
  if (!configured) return null;
  if (!ready) return <p className="muted small">Loading the schedule…</p>;
  const groups = teamsOf(db)
    .map((team) => ({ team, duties: positionsOf(db, team.id) }))
    .filter((g) => g.duties.length);
  const dates = serviceDates(db, addDays(sundayOnOrAfter(from), -7 * past), weeks + past);
  const firstUpcoming = dates.find((d) => d >= from);
  return (
    <div className="table-wrap schedule-wrap">
      <table className="table compact sched-overview">
        <thead>
          <tr>
            <th className="sticky-col" rowSpan={2}>
              Date
            </th>
            <th rowSpan={2}>Topic</th>
            {groups.map(({ team, duties }) =>
              duties.length > 1 ? (
                <th key={team.id} className="team-start team-head" colSpan={duties.length}>
                  {team.name}
                </th>
              ) : (
                <th key={team.id} className="team-start" rowSpan={2}>
                  {team.name}
                </th>
              ),
            )}
          </tr>
          <tr>
            {groups
              .filter((g) => g.duties.length > 1)
              .flatMap((g) =>
                g.duties.map((p, i) => (
                  <th key={p.id} className={i === 0 ? 'team-start' : ''}>
                    {p.name}
                  </th>
                )),
              )}
          </tr>
        </thead>
        <tbody>
          {dates.map((d) => {
            const isPast = d < from;
            return (
              <tr key={d} className={isPast ? 'past' : d === firstUpcoming ? 'first-upcoming' : ''}>
                <th className="sticky-col">
                  <button className="link" onClick={() => onOpen(d)}>
                    {shortDate(d)}
                  </button>
                </th>
                <td>{db.SchedDates.find((x) => x.date === d)?.title}</td>
                {groups.flatMap(({ duties }) =>
                  duties.map((p, i) => (
                    <td key={p.id} className={i === 0 ? 'team-start' : ''}>
                      {assigned(db, d, p.id).map((a) => {
                        const w = isPast ? [] : warningsFor(db, a);
                        return (
                          <div key={a.id} title={w.join('\n') || undefined}>
                            {a.name}
                            {w.length > 0 && ' ⚠'} <ConfirmMark a={a} small />
                          </div>
                        );
                      })}
                    </td>
                  )),
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
