// Volunteer Scheduler data. Lives in the attendance Google Sheet (tabs starting with "Sched"), so
// coordinators — who sign in with their own code, not the staff passcode — can reach it.
import type { FieldType, RawRow } from '../data/schema';
import { fromRawRow, toRawRow } from '../data/liveStore';

export const SCHED_SCHEMA = {
  SchedTeams: { id: 'string', name: 'string', kind: 'string', sort: 'number', active: 'bool' },
  SchedPositions: { id: 'string', teamId: 'string', name: 'string', slots: 'number', sort: 'number', active: 'bool' },
  SchedRoster: { id: 'string', teamId: 'string', personKey: 'string', name: 'string', positions: 'string', frequency: 'string', notes: 'string', active: 'bool' },
  SchedAway: { id: 'string', personKey: 'string', name: 'string', from: 'string', to: 'string', note: 'string', updatedBy: 'string', updatedAt: 'string' },
  SchedAssign: { id: 'string', date: 'string', teamId: 'string', positionId: 'string', personKey: 'string', name: 'string', note: 'string', updatedBy: 'string', updatedAt: 'string', status: 'string', statusBy: 'string', statusAt: 'string' },
  SchedDates: { id: 'string', date: 'string', title: 'string', notes: 'string', extra: 'bool', updatedBy: 'string', updatedAt: 'string' },
  SchedCoordinators: { id: 'string', name: 'string', personKey: 'string', teams: 'string', codeHash: 'string', codeHint: 'string', active: 'bool', createdBy: 'string', createdAt: 'string' },
  SchedConfig: { id: 'string', value: 'string' },
} as const satisfies Record<string, Record<string, FieldType>>;

export type SchedTable = keyof typeof SCHED_SCHEMA;

/** service = Sunday (or special) service; weekly = a job for the week, like cleaning. */
export type TeamKind = 'service' | 'weekly';
export type Frequency = 'weekly' | 'twice' | 'monthly' | 'as_needed';
export const FREQUENCIES: { id: Frequency; label: string; gap: number }[] = [
  { id: 'weekly', label: 'Every week', gap: 0 },
  { id: 'twice', label: 'Twice a month', gap: 14 },
  { id: 'monthly', label: 'Once a month', gap: 28 },
  { id: 'as_needed', label: 'As needed', gap: 28 },
];

export interface Team { id: string; name: string; kind: TeamKind; sort: number; active: boolean }
/** slots: how many people the position needs; 0 = any number. */
export interface Position { id: string; teamId: string; name: string; slots: number; sort: number; active: boolean }
/** personKey: a People id from the attendance list, or "n:<name>" for someone typed in. */
export interface RosterEntry { id: string; teamId: string; personKey: string; name: string; positions: string; frequency: Frequency; notes: string; active: boolean }
export interface Away { id: string; personKey: string; name: string; from: string; to: string; note: string; updatedBy: string; updatedAt: string }
/** status: 'confirmed', or blank until they say yes. */
export interface Assignment { id: string; date: string; teamId: string; positionId: string; personKey: string; name: string; note: string; updatedBy: string; updatedAt: string; status: string; statusBy: string; statusAt: string }
/** One row per service date that has a title/notes, plus special services (extra = not a Sunday). */
export interface ServiceDate { id: string; date: string; title: string; notes: string; extra: boolean; updatedBy: string; updatedAt: string }
export interface Coordinator { id: string; name: string; personKey: string; teams: string; codeHash: string; codeHint: string; active: boolean; createdBy: string; createdAt: string }
export interface ConfigRow { id: string; value: string }

export interface SchedDB {
  SchedTeams: Team[];
  SchedPositions: Position[];
  SchedRoster: RosterEntry[];
  SchedAway: Away[];
  SchedAssign: Assignment[];
  SchedDates: ServiceDate[];
  SchedCoordinators: Coordinator[];
  SchedConfig: ConfigRow[];
}

export function fromRawSched(table: SchedTable, raw: RawRow) {
  const out = fromRawRow(SCHED_SCHEMA[table], raw);
  if ('active' in SCHED_SCHEMA[table] && raw.active === '') out.active = true;
  if (table === 'SchedTeams' && out.kind !== 'weekly') out.kind = 'service';
  if (table === 'SchedRoster' && !FREQUENCIES.some((f) => f.id === out.frequency)) out.frequency = 'monthly';
  return out;
}
export const toRawSched = (table: SchedTable, obj: object) => toRawRow(SCHED_SCHEMA[table], obj);

/** Admins can authorize coordinators and add teams. */
export const DEFAULT_ADMINS = ['Matt Wolford', 'Brandon Schmidt'];

/** Starting teams (fixed ids so two people opening it at once don't create doubles). */
export function defaultTeams(): { teams: Team[]; positions: Position[] } {
  const spec: [string, string, TeamKind, [string, number][]][] = [
    ['service', 'Service', 'service', [['Host', 1], ['Speaker', 1], ['Greeters', 0]]],
    ['worship', 'Worship', 'service', [['Leader', 1], ['Vocals', 0], ['Keys', 1], ['Guitar', 1], ['Bass', 1], ['Drums', 1]]],
    ['media', 'Media', 'service', [['Screens', 1], ['Sound', 1], ['Photos / social', 1]]],
    ['kids', 'Kids classes', 'service', [['Kids (K–5th)', 2], ['Pre-school', 2]]],
    ['nursery', 'Nursery', 'service', [['Nursery', 2]]],
    ['cleaning', 'Cleaning', 'weekly', [['Families', 0]]],
  ];
  const teams: Team[] = [];
  const positions: Position[] = [];
  spec.forEach(([id, name, kind, pos], i) => {
    teams.push({ id: 'team_' + id, name, kind, sort: i, active: true });
    pos.forEach(([p, slots], j) => positions.push({ id: `pos_${id}_${j + 1}`, teamId: 'team_' + id, name: p, slots, sort: j, active: true }));
  });
  return { teams, positions };
}
