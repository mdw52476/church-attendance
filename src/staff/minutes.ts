// Meeting minutes: a snapshot taken when someone taps End meeting, so later edits to tasks don't
// rewrite what happened in the meeting.
import { STAFF, TASK_STATUS, splitNames, type Meeting, type StaffDB } from './schema';
import type { SchedDB } from '../sched/schema';
import { label } from '../sched/logic';
import { fmtDate } from '../util';

export interface Minutes {
  prayerAdded: string[];
  prayerAnswered: { request: string; note: string }[];
  tasksAdded: { title: string; who: string; priority: boolean }[];
  tasksDone: { title: string; who: string }[];
  tasksUpdated: { title: string; who: string; status: string }[];
  schedule: { date: string; filled: string }[];
}

const who = (s: string) =>
  splitNames(s)
    .map((n) => (STAFF.includes(n) ? n.split(' ')[0] : n))
    .join(', ');

const inWindow = (t: string, from: string, to: string) => !!t && t >= from && t <= to;

/** Schedule lines are the Scheduler spots changed during the meeting (by anyone, coordinators included). */
export function buildMinutes(db: StaffDB, sched: SchedDB | null, m: Meeting, endIso: string): Minutes {
  const from = m.startedAt || m.date;
  const added = db.Tasks.filter((t) => inWindow(t.createdAt, from, endIso));
  const done = db.Tasks.filter((t) => t.status === 'done' && inWindow(t.doneAt, from, endIso));
  const skip = new Set([...added, ...done].map((t) => t.id));
  return {
    prayerAdded: db.Prayer.filter((p) => p.addedOn === m.date).map((p) => p.request),
    prayerAnswered: db.Prayer.filter((p) => p.answeredOn === m.date).map((p) => ({ request: p.request, note: p.answerNote })),
    tasksAdded: added.map((t) => ({ title: t.title, who: who(t.assignees), priority: t.priority })),
    tasksDone: done.filter((t) => !added.includes(t)).map((t) => ({ title: t.title, who: who(t.assignees) })),
    tasksUpdated: db.Tasks.filter((t) => !skip.has(t.id) && inWindow(t.updatedAt, from, endIso)).map((t) => ({
      title: t.title,
      who: who(t.assignees),
      status: TASK_STATUS.find((s) => s.id === t.status)?.label ?? t.status,
    })),
    schedule: sched ? scheduleChanges(sched, from, endIso) : [],
  };
}

export function parseMinutes(m: Meeting): Minutes | null {
  if (!m.minutes) return null;
  try {
    return JSON.parse(m.minutes) as Minutes;
  } catch {
    return null;
  }
}

const time = (iso: string) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');

export function duration(m: Meeting) {
  if (!m.startedAt || !m.endedAt) return '';
  const mins = Math.max(1, Math.round((Date.parse(m.endedAt) - Date.parse(m.startedAt)) / 60000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} hr ${mins % 60 ? `${mins % 60} min` : ''}`.trim();
}

export function timeRange(m: Meeting) {
  return m.startedAt ? `${time(m.startedAt)}${m.endedAt ? ` – ${time(m.endedAt)}` : ''}` : '';
}

/** Plain-text minutes, for pasting into a text or email. */
export function minutesText(m: Meeting, x: Minutes | null): string {
  const out: string[] = [];
  const sec = (title: string, lines: string[]) => {
    if (!lines.length) return;
    out.push('', title.toUpperCase(), ...lines.map((l) => '• ' + l));
  };
  const para = (title: string, text: string) => {
    if (!text.trim()) return;
    out.push('', title.toUpperCase(), text.trim());
  };
  out.push(`Staff Meeting — ${fmtDate(m.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`);
  if (m.startedAt) out.push(`${timeRange(m)}${duration(m) ? ` (${duration(m)})` : ''}`);
  if (m.attendees) out.push(`Present: ${splitNames(m.attendees).join(', ')}`);
  if (x) {
    sec('New prayer requests', x.prayerAdded);
    sec(
      'Answered prayer',
      x.prayerAnswered.map((p) => p.request + (p.note ? ` — ${p.note}` : '')),
    );
  }
  para('Holy Spirit time', m.holySpirit);
  para('Previous week', m.recapNotes);
  if (x) {
    sec('New tasks', x.tasksAdded.map((t) => `${t.priority ? '★ ' : ''}${t.title}${t.who ? ` (${t.who})` : ''}`));
    sec('Completed', x.tasksDone.map((t) => `${t.title}${t.who ? ` (${t.who})` : ''}`));
    sec('Task updates', x.tasksUpdated.map((t) => `${t.title}${t.who ? ` (${t.who})` : ''}: ${t.status}`));
    sec('Schedule', x.schedule.map((r) => `${fmtDate(r.date, { month: 'numeric', day: 'numeric' })}: ${r.filled || '(cleared)'}`));
  }
  para('Other notes', m.notes);
  return out.join('\n');
}

function scheduleChanges(sched: SchedDB, from: string, to: string) {
  const changed = sched.SchedAssign.filter((a) => inWindow(a.updatedAt, from, to));
  const dates = [...new Set(changed.map((a) => a.date))].sort();
  return dates.map((date) => {
    const byLabel = new Map<string, string[]>();
    for (const a of changed.filter((x) => x.date === date)) byLabel.set(label(sched, a), [...(byLabel.get(label(sched, a)) ?? []), a.name]);
    return { date, filled: [...byLabel.entries()].map(([l, n]) => `${l}: ${n.join(', ')}`).join(' · ') };
  });
}
