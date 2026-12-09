// Staff Meetings data. Lives in its own Google Sheet (config.json → staffSpreadsheetId), one tab per table.
import type { FieldType, RawRow } from '../data/schema';

export const STAFF_SCHEMA = {
  Meetings: {
    id: 'string',
    date: 'string',
    holySpirit: 'string',
    recapNotes: 'string',
    notes: 'string',
    attendees: 'string', // "; "-separated
    startedAt: 'string',
    startedBy: 'string',
    endedAt: 'string',
    minutes: 'string', // JSON snapshot taken at End meeting (see minutes.ts)
    updatedBy: 'string',
    updatedAt: 'string',
  },
  Prayer: { id: 'string', request: 'string', notes: 'string', addedOn: 'string', addedBy: 'string', answeredOn: 'string', answerNote: 'string' },
  Tasks: {
    id: 'string',
    title: 'string',
    notes: 'string',
    assignees: 'string', // "; "-separated names (staff or entries from Assignees)
    priority: 'bool',
    status: 'string', // not_started | in_progress | done
    due: 'string',
    createdBy: 'string',
    createdAt: 'string',
    updatedBy: 'string',
    updatedAt: 'string',
    doneAt: 'string',
  },
  Assignees: { id: 'string', name: 'string', kind: 'string', active: 'bool' },
  Schedule: { id: 'string', date: 'string', host: 'string', worship: 'string', speaker: 'string', topic: 'string', screens: 'string', sound: 'string', nursery: 'string', kids: 'string', prek: 'string', greeters: 'string', updatedBy: 'string', updatedAt: 'string' },
  Dates: { id: 'string', date: 'string', title: 'string', notes: 'string' },
} as const satisfies Record<string, Record<string, FieldType>>;

export type StaffTable = keyof typeof STAFF_SCHEMA;
export const STAFF_TABLES = Object.keys(STAFF_SCHEMA) as StaffTable[];

export const STAFF = ['Matt Wolford', 'Brandon Schmidt', 'Kaleigh Speer'];

export type TaskStatus = 'not_started' | 'in_progress' | 'done';
export const TASK_STATUS: { id: TaskStatus; label: string }[] = [
  { id: 'not_started', label: 'Not started' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'done', label: 'Completed' },
];

export interface Meeting { id: string; date: string; holySpirit: string; recapNotes: string; notes: string; attendees: string; startedAt: string; startedBy: string; endedAt: string; minutes: string; updatedBy: string; updatedAt: string }
export const blankMeeting = (date: string): Meeting => ({ id: 'mtg_' + date, date, holySpirit: '', recapNotes: '', notes: '', attendees: '', startedAt: '', startedBy: '', endedAt: '', minutes: '', updatedBy: '', updatedAt: '' });
export interface Prayer { id: string; request: string; notes: string; addedOn: string; addedBy: string; answeredOn: string; answerNote: string }
export interface Task { id: string; title: string; notes: string; assignees: string; priority: boolean; status: TaskStatus; due: string; createdBy: string; createdAt: string; updatedBy: string; updatedAt: string; doneAt: string }
export interface Assignee { id: string; name: string; kind: 'person' | 'ministry'; active: boolean }
export interface ScheduleRow { id: string; date: string; host: string; worship: string; speaker: string; topic: string; screens: string; sound: string; nursery: string; kids: string; prek: string; greeters: string; updatedBy: string; updatedAt: string }
export interface DateItem { id: string; date: string; title: string; notes: string }

export interface StaffDB {
  Meetings: Meeting[];
  Prayer: Prayer[];
  Tasks: Task[];
  Assignees: Assignee[];
  Schedule: ScheduleRow[];
  Dates: DateItem[];
}

export const SCHEDULE_COLS: { id: keyof ScheduleRow; label: string }[] = [
  { id: 'host', label: 'Host' },
  { id: 'worship', label: 'Worship' },
  { id: 'speaker', label: 'Speaker' },
  { id: 'topic', label: 'Topic' },
  { id: 'screens', label: 'Screens' },
  { id: 'sound', label: 'Sound' },
  { id: 'nursery', label: 'Nursery' },
  { id: 'kids', label: 'Kids' },
  { id: 'prek', label: 'Pre-K' },
  { id: 'greeters', label: 'Greeters' },
];

export const splitNames = (s: string) =>
  s
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean);

export function fromRawStaff<T>(table: StaffTable, raw: RawRow): T {
  const out: Record<string, unknown> = { ...raw };
  for (const [k, t] of Object.entries(STAFF_SCHEMA[table] as Record<string, FieldType>)) {
    const v = raw[k] ?? '';
    out[k] = t === 'bool' ? v === 'TRUE' || v === 'true' || v === '1' : t === 'number' ? Number(v) || 0 : String(v);
  }
  if (table === 'Tasks' && !['not_started', 'in_progress', 'done'].includes(out.status as string)) out.status = 'not_started';
  if (table === 'Assignees' && raw.active === '') out.active = true;
  return out as T;
}

export function toRawStaff(table: StaffTable, obj: object): RawRow {
  const cols = STAFF_SCHEMA[table] as Record<string, FieldType>;
  const out: RawRow = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) out[k] = cols[k] === 'bool' ? (v ? 'TRUE' : 'FALSE') : v == null ? '' : String(v);
  return out;
}
