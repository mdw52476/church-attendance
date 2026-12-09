// The staff meeting agenda: Prayer → Previous Week → Attendance → Upcoming → Tasks.
// Prayer requests, tasks and the schedule carry over from meeting to meeting; the notes boxes belong
// to the meeting date picked at the top.
import { useMemo, useState } from 'react';
import { useStore } from '../data/store';
import { useStaff } from './store';
import { AutoText, CellInput, Section } from './parts';
import { TaskBoard } from './Tasks';
import { SCHEDULE_COLS, type DateItem, type Meeting, type Prayer, type ScheduleRow } from './schema';
import { absentees, attendanceByEvent } from '../logic/stats';
import { Empty, Icon, Modal } from '../components/ui';
import { addDays, displayName, fmtDate, parseDate, todayStr, uid } from '../util';
import type { Attendance, ChurchEvent, DB } from '../types';

const md = (d: string) => fmtDate(d, { month: 'numeric', day: 'numeric' });
const longDate = (d: string) => fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

export function AgendaPage({ date, onNavigate }: { date: string; onNavigate: (p: string) => void }) {
  const { db: sdb, save } = useStaff();
  const meeting = sdb.Meetings.find((m) => m.date === date);
  const setField = (field: 'holySpirit' | 'recapNotes' | 'notes', value: string) => {
    const base: Meeting = meeting ?? { id: 'mtg_' + date, date, holySpirit: '', recapNotes: '', notes: '', updatedBy: '', updatedAt: '' };
    save('Meetings', { ...base, [field]: value }, meeting ? [field] : undefined);
  };
  const others = sdb.Meetings.filter((m) => m.date !== date).sort((a, b) => b.date.localeCompare(a.date));
  const prev = others.find((m) => m.date < date);

  return (
    <div className="page staff-page agenda">
      <div className="page-head">
        <div>
          <h1>Staff Meeting</h1>
          <p className="muted small">{longDate(date)}</p>
        </div>
        <span className="spacer" />
        <input className="date-pick" type="date" value={date} aria-label="Meeting date" onChange={(e) => e.target.value && onNavigate('/staff?date=' + e.target.value)} />
        <button className="icon-btn no-print" onClick={() => window.print()} aria-label="Print agenda" title="Print">
          <Icon name="printer" />
        </button>
      </div>
      {date !== todayStr() && (
        <div className="banner subtle no-print">
          Showing notes from {md(date)}.{' '}
          <button className="link" onClick={() => onNavigate('/staff')}>
            Go to today
          </button>
        </div>
      )}

      <Section id="prayer" title="Prayer">
        <PrayerList />
        <h4 className="sub">Holy Spirit time</h4>
        <AutoText value={meeting?.holySpirit ?? ''} onSave={(v) => setField('holySpirit', v)} placeholder="What's God saying to us? Notes from this meeting…" rows={3} />
        {prev?.holySpirit && (
          <details className="prev-notes">
            <summary>Last meeting ({md(prev.date)})</summary>
            <p className="pre">{prev.holySpirit}</p>
          </details>
        )}
      </Section>

      <Section id="previous" title="Previous Week">
        <Recap date={date} />
        <h4 className="sub">Things to note</h4>
        <AutoText value={meeting?.recapNotes ?? ''} onSave={(v) => setField('recapNotes', v)} placeholder="How Sunday went, follow-ups, ideas from Sunday…" rows={3} />
        {prev?.recapNotes && (
          <details className="prev-notes">
            <summary>Last meeting ({md(prev.date)})</summary>
            <p className="pre">{prev.recapNotes}</p>
          </details>
        )}
      </Section>

      <Section id="attendance" title="Attendance" extra={<button className="btn sm ghost no-print" onClick={() => onNavigate('/reports')}>Reports</button>}>
        <AttendanceTables date={date} />
      </Section>

      <Section id="upcoming" title="Upcoming">
        <ScheduleGrid from={date} />
        <h4 className="sub">Upcoming dates</h4>
        <UpcomingDates from={date} />
      </Section>

      <Section id="tasks" title="Tasks">
        <TaskBoard />
      </Section>

      <Section id="notes" title="Other notes">
        <AutoText value={meeting?.notes ?? ''} onSave={(v) => setField('notes', v)} placeholder="Anything else from this meeting" rows={3} />
      </Section>
    </div>
  );
}

// ---------------- Prayer ----------------

function PrayerList() {
  const { db, save, remove, user } = useStaff();
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<Prayer | null>(null);
  const [answering, setAnswering] = useState<Prayer | null>(null);
  const [note, setNote] = useState('');
  const open = db.Prayer.filter((p) => !p.answeredOn).sort((a, b) => a.addedOn.localeCompare(b.addedOn) || a.id.localeCompare(b.id));
  const answered = db.Prayer.filter((p) => p.answeredOn).sort((a, b) => b.answeredOn.localeCompare(a.answeredOn));

  const add = () => {
    const r = text.trim();
    if (!r) return;
    save('Prayer', { id: uid('pr'), request: r, notes: '', addedOn: todayStr(), addedBy: user, answeredOn: '', answerNote: '' });
    setText('');
  };

  return (
    <div className="prayer">
      <ul className="prayer-list">
        {open.map((p) => (
          <li key={p.id}>
            <button className="prayer-main" onClick={() => setEditing(p)}>
              <span>{p.request}</span>
              {p.notes && <span className="task-notes">{p.notes}</span>}
              <span className="muted small">since {md(p.addedOn)}</span>
            </button>
            <button
              className="btn sm no-print"
              onClick={() => {
                setNote('');
                setAnswering(p);
              }}
            >
              Answered
            </button>
          </li>
        ))}
        {!open.length && <li className="muted small">No prayer requests yet.</li>}
      </ul>
      <div className="inline-add no-print">
        <input value={text} placeholder="Add a prayer request" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn sm primary" onClick={add} disabled={!text.trim()}>
          Add
        </button>
      </div>
      {answered.length > 0 && (
        <details className="done-list no-print">
          <summary>Answered prayer ({answered.length})</summary>
          <ul className="prayer-list answered">
            {answered.map((p) => (
              <li key={p.id}>
                <div className="prayer-main">
                  <span>{p.request}</span>
                  <span className="muted small">
                    Answered {md(p.answeredOn)}
                    {p.answerNote ? ` — ${p.answerNote}` : ''}
                  </span>
                </div>
                <button className="btn sm ghost" onClick={() => save('Prayer', { ...p, answeredOn: '', answerNote: '' }, ['answeredOn', 'answerNote'])}>
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {answering && (
        <Modal
          title="Prayer answered 🙌"
          onClose={() => setAnswering(null)}
          footer={
            <>
              <button className="btn" onClick={() => setAnswering(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  save('Prayer', { ...answering, answeredOn: todayStr(), answerNote: note.trim() }, ['answeredOn', 'answerNote']);
                  setAnswering(null);
                }}
              >
                Mark answered
              </button>
            </>
          }
        >
          <p>
            <b>{answering.request}</b>
          </p>
          <label className="field">
            <span>How was it answered? (optional)</span>
            <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </Modal>
      )}
      {editing && <PrayerEditor p={editing} onClose={() => setEditing(null)} onSave={(n) => save('Prayer', n, ['request', 'notes'])} onDelete={() => remove('Prayer', editing.id)} />}
    </div>
  );
}

function PrayerEditor({ p, onClose, onSave, onDelete }: { p: Prayer; onClose: () => void; onSave: (p: Prayer) => void; onDelete: () => void }) {
  const [r, setR] = useState(p.request);
  const [n, setN] = useState(p.notes);
  const [sure, setSure] = useState(false);
  return (
    <Modal
      title="Prayer request"
      onClose={onClose}
      footer={
        <>
          <button
            className="btn danger"
            onClick={() => {
              if (!sure) return setSure(true);
              onDelete();
              onClose();
            }}
          >
            {sure ? 'Tap again to delete' : 'Delete'}
          </button>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!r.trim()}
            onClick={() => {
              onSave({ ...p, request: r.trim(), notes: n.trim() });
              onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <label className="field">
        <span>Request</span>
        <input value={r} onChange={(e) => setR(e.target.value)} />
      </label>
      <label className="field">
        <span>Notes / updates</span>
        <textarea rows={4} value={n} onChange={(e) => setN(e.target.value)} />
      </label>
      <p className="muted small">
        Added {fmtDate(p.addedOn)}
        {p.addedBy ? ` by ${p.addedBy}` : ''}
      </p>
    </Modal>
  );
}

// ---------------- Previous week (from attendance) ----------------

const typeIds = (db: DB, test: (kind: string, name: string, id: string) => boolean) => db.EventTypes.filter((t) => test(t.kind, t.name, t.id)).map((t) => t.id);
const sundayIds = (db: DB) => {
  const ids = typeIds(db, (k, _n, id) => k === 'sunday' || id === 'et_sunday');
  return ids.length ? ids : ['et_sunday'];
};

function nameOf(db: DB, a: Attendance) {
  const p = db.People.find((x) => x.id === a.personId);
  return p ? displayName(p) : a.personName || 'Unnamed';
}

function Recap({ date }: { date: string }) {
  const { db } = useStore();
  const [allMissing, setAllMissing] = useState(false);
  const sIds = sundayIds(db);
  const sunday = db.Events.filter((e) => sIds.includes(e.eventTypeId) && e.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0];
  const rows = useMemo(() => (sunday ? db.Attendance.filter((a) => a.eventId === sunday.id) : []), [db, sunday]);
  const missing = useMemo(() => (sunday ? absentees(db, sIds, 3, sunday.date) : []), [db, sunday]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sunday) return <Empty>No Sunday attendance recorded yet.</Empty>;
  const first = rows.filter((a) => a.category === 'first_time');
  const ret = rows.filter((a) => a.category === 'returning');
  const total = rows.length + (sunday.anonCount || 0);
  const shown = allMissing ? missing : missing.slice(0, 10);

  return (
    <div className="recap">
      <p className="recap-head">
        <b>Sunday {md(sunday.date)}</b> · {total} people
        {sunday.anonCount ? ` (incl. ${sunday.anonCount} not named)` : ''}
      </p>
      <div className="recap-grid">
        <div>
          <h5>
            <span className="chip sm cat-first_time">First-time guests</span>
          </h5>
          {first.length ? (
            <ul>
              {first.map((a) => (
                <li key={a.id}>{nameOf(db, a)}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">None</p>
          )}
        </div>
        <div>
          <h5>
            <span className="chip sm cat-returning">Returning guests</span>
          </h5>
          {ret.length ? (
            <ul>
              {ret.map((a) => (
                <li key={a.id}>{nameOf(db, a)}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">None</p>
          )}
        </div>
        <div>
          <h5>Regulars who haven't been here in a bit</h5>
          {missing.length ? (
            <>
              <ul>
                {shown.map((m) => (
                  <li key={m.person.id}>
                    {displayName(m.person)} <span className="muted small">· {m.missed} Sundays{m.last ? `, last ${md(m.last)}` : ''}</span>
                  </li>
                ))}
              </ul>
              {missing.length > 10 && (
                <button className="link no-print" onClick={() => setAllMissing(!allMissing)}>
                  {allMissing ? 'Show fewer' : `Show all ${missing.length}`}
                </button>
              )}
            </>
          ) : (
            <p className="muted small">Everyone's been here in the last 3 Sundays.</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------- Attendance tables ----------------

interface Col {
  ev: ChurchEvent;
  rows: Attendance[];
}

function AttendanceTables({ date }: { date: string }) {
  const { db } = useStore();
  const byEv = useMemo(() => attendanceByEvent(db), [db]);
  const cols = (ids: string[], n: number): Col[] =>
    db.Events.filter((e) => ids.includes(e.eventTypeId) && e.date <= date)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, n)
      .map((ev) => ({ ev, rows: byEv.get(ev.id) ?? [] }));

  const sunday = cols([...sundayIds(db), ...typeIds(db, (k) => k === 'special')], 10);
  const youth = cols(typeIds(db, (k) => k === 'youth'), 8);
  const midweek = cols(typeIds(db, (_k, n, id) => id === 'et_midweek' || /mid-?week/i.test(n)), 8);
  const count = (c: Col, f: (a: Attendance) => boolean) => c.rows.filter(f).length;
  const total = (c: Col) => c.rows.length + (c.ev.anonCount || 0);
  const label = (c: Col) => (c.ev.name && db.EventTypes.find((t) => t.id === c.ev.eventTypeId)?.kind === 'special' ? c.ev.name : md(c.ev.date));

  if (!sunday.length && !youth.length && !midweek.length) return <Empty>No attendance recorded yet.</Empty>;
  return (
    <div className="att-tables">
      {sunday.length > 0 && (
        <AttTable
          title="Sundays"
          cols={sunday}
          label={label}
          rows={[
            { name: 'Total', f: total, strong: true },
            { name: 'Kids (Pre-K–5th)', f: (c) => count(c, (a) => a.ageGroup === 'kids' || a.ageGroup === 'prek') },
            { name: 'Babies (0–2)', f: (c) => count(c, (a) => a.ageGroup === 'infant' || a.ageGroup === 'toddler') },
            { name: 'Youth', f: (c) => count(c, (a) => a.ageGroup === 'youth') },
            { name: '1st-time guests', f: (c) => count(c, (a) => a.category === 'first_time') },
            { name: 'Returning guests', f: (c) => count(c, (a) => a.category === 'returning') },
          ]}
        />
      )}
      {youth.length > 0 && (
        <AttTable
          title="Youth (Wednesdays)"
          cols={youth}
          label={(c) => md(c.ev.date)}
          rows={[
            { name: 'Youth', f: total, strong: true },
            { name: '1st-time guests', f: (c) => count(c, (a) => a.category === 'first_time') },
          ]}
        />
      )}
      {midweek.length > 0 && <AttTable title="Mid-week gatherings" cols={midweek} label={(c) => md(c.ev.date)} rows={[{ name: 'Total', f: total, strong: true }]} />}
    </div>
  );
}

function AttTable({ title, cols, label, rows }: { title: string; cols: Col[]; label: (c: Col) => string; rows: { name: string; f: (c: Col) => number; strong?: boolean }[] }) {
  return (
    <div className="att-table">
      <h4 className="sub">{title}</h4>
      <div className="table-wrap">
        <table className="table compact">
          <thead>
            <tr>
              <th />
              {cols.map((c) => (
                <th key={c.ev.id} className="num">
                  {label(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className={r.strong ? 'strong' : ''}>
                <th>{r.name}</th>
                {cols.map((c) => (
                  <td key={c.ev.id} className="num">
                    {r.f(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------- Schedule (next 8 Sundays) ----------------

export function nextSundays(from: string, n: number) {
  const d = parseDate(from);
  const first = addDays(from, (7 - d.getDay()) % 7);
  return Array.from({ length: n }, (_, i) => addDays(first, i * 7));
}

export function ScheduleGrid({ from, weeks = 8 }: { from: string; weeks?: number }) {
  const { db, save } = useStaff();
  const dates = nextSundays(from, weeks);
  const rowFor = (date: string): ScheduleRow =>
    db.Schedule.find((r) => r.date === date) ?? { id: 'sch_' + date, date, host: '', worship: '', speaker: '', topic: '', screens: '', sound: '', nursery: '', kids: '', prek: '', greeters: '' };
  const set = (date: string, col: keyof ScheduleRow, v: string) => {
    const exists = db.Schedule.some((r) => r.date === date);
    save('Schedule', { ...rowFor(date), [col]: v }, exists ? [col] : undefined);
  };
  return (
    <div className="table-wrap schedule-wrap">
      <table className="table compact schedule">
        <thead>
          <tr>
            <th className="sticky-col">Sunday</th>
            {SCHEDULE_COLS.map((c) => (
              <th key={c.id}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dates.map((d) => {
            const r = rowFor(d);
            return (
              <tr key={d}>
                <th className="sticky-col">{md(d)}</th>
                {SCHEDULE_COLS.map((c) => (
                  <td key={c.id}>
                    <CellInput value={r[c.id]} onSave={(v) => set(d, c.id, v)} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function UpcomingDates({ from, showPast }: { from: string; showPast?: boolean }) {
  const { db, save, remove } = useStaff();
  const [date, setDate] = useState('');
  const [title, setTitle] = useState('');
  const list = db.Dates.filter((d) => showPast || d.date >= from).sort((a, b) => a.date.localeCompare(b.date));
  const add = () => {
    if (!date || !title.trim()) return;
    save('Dates', { id: uid('dt'), date, title: title.trim(), notes: '' });
    setTitle('');
    setDate('');
  };
  return (
    <div className="dates">
      <ul className="date-list">
        {list.map((d: DateItem) => (
          <li key={d.id} className={d.date < todayStr() ? 'past' : ''}>
            <span className="date-badge">
              <b>{fmtDate(d.date, { day: 'numeric' })}</b>
              <span>{fmtDate(d.date, { month: 'short' })}</span>
            </span>
            <CellInput className="grow" value={d.title} onSave={(v) => (v ? save('Dates', { ...d, title: v }, ['title']) : remove('Dates', d.id))} />
            <span className="muted small">{fmtDate(d.date, { weekday: 'short' })}</span>
            <button className="icon-btn sm no-print" aria-label={`Remove ${d.title}`} onClick={() => remove('Dates', d.id)}>
              <Icon name="x" size={16} />
            </button>
          </li>
        ))}
        {!list.length && <li className="muted small">Nothing coming up yet.</li>}
      </ul>
      <div className="inline-add no-print">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
        <input value={title} placeholder="What's happening" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn sm primary" onClick={add} disabled={!date || !title.trim()}>
          Add
        </button>
      </div>
    </div>
  );
}

// ---------------- Schedule tab & past meetings ----------------

export function SchedulePage() {
  const today = todayStr();
  return (
    <div className="page staff-page">
      <div className="page-head">
        <h1>Schedule</h1>
      </div>
      <div className="card">
        <div className="card-head">
          <h3>Next 8 Sundays</h3>
        </div>
        <p className="muted small">Type in any box; it saves when you leave it. (A full volunteer scheduler will replace this later.)</p>
        <ScheduleGrid from={today} />
      </div>
      <div className="card">
        <div className="card-head">
          <h3>Upcoming dates</h3>
        </div>
        <UpcomingDates from={today} />
      </div>
    </div>
  );
}

export function PastMeetings({ onNavigate }: { onNavigate: (p: string) => void }) {
  const { db } = useStaff();
  const list = [...db.Meetings].sort((a, b) => b.date.localeCompare(a.date));
  const snippet = (m: Meeting) => [m.holySpirit, m.recapNotes, m.notes].filter(Boolean).join(' · ');
  return (
    <div className="page staff-page">
      <div className="page-head">
        <h1>Past meetings</h1>
      </div>
      {list.length ? (
        <div className="card">
          <ul className="meeting-list">
            {list.map((m) => (
              <li key={m.id}>
                <button onClick={() => onNavigate('/staff?date=' + m.date)}>
                  <span className="date-badge">
                    <b>{fmtDate(m.date, { day: 'numeric' })}</b>
                    <span>{fmtDate(m.date, { month: 'short' })}</span>
                  </span>
                  <span className="meeting-text">
                    <b>{longDate(m.date)}</b>
                    <span className="muted small">{snippet(m) || 'No notes'}</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <Empty>Meetings show up here once someone types notes in the agenda.</Empty>
      )}
      <p className="muted small">Your old Google Docs are still in Drive under Shared with me › Staff › Staff Meetings.</p>
    </div>
  );
}

