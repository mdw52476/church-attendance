// Services planner data: plans (and templates), their order of service, times, and the song library.
// Lives in the attendance Google Sheet (tabs starting with "Svc"), next to the Scheduler's tabs.
// Who's serving isn't stored here; plans show the Scheduler's teams for the same date.
import type { FieldType, RawRow } from '../data/schema';
import { fromRawRow, toRawRow } from '../data/liveStore';

export const SVC_SCHEMA = {
  SvcTypes: { id: 'string', name: 'string', time: 'string', sort: 'number', active: 'bool' },
  SvcPlans: { id: 'string', kind: 'string', typeId: 'string', date: 'string', time: 'string', title: 'string', series: 'string', notes: 'string', createdAt: 'string', updatedBy: 'string', updatedAt: 'string' },
  SvcItems: {
    id: 'string', planId: 'string', kind: 'string', title: 'string', length: 'number', person: 'string', notes: 'string', av: 'string', band: 'string', vocals: 'string',
    songId: 'string', key: 'string', link: 'string', sort: 'number', updatedBy: 'string', updatedAt: 'string',
  },
  SvcTimes: { id: 'string', planId: 'string', label: 'string', offset: 'number', time: 'string', teams: 'string', updatedBy: 'string', updatedAt: 'string' },
  SvcSongs: {
    id: 'string', title: 'string', artist: 'string', ccli: 'string', keys: 'string', bpm: 'string', length: 'number', themes: 'string', links: 'string', notes: 'string',
    lastUsed: 'string', active: 'bool', createdAt: 'string', updatedBy: 'string', updatedAt: 'string',
  },
} as const satisfies Record<string, Record<string, FieldType>>;

export type SvcTable = keyof typeof SVC_SCHEMA;
export type ItemKind = 'header' | 'item' | 'song' | 'media';

export const KINDS: { id: ItemKind; label: string; icon: string }[] = [
  { id: 'header', label: 'Header', icon: 'heading' },
  { id: 'item', label: 'Item', icon: 'list' },
  { id: 'song', label: 'Song', icon: 'music' },
  { id: 'media', label: 'Media', icon: 'media' },
];

/** The note columns on an order of service. */
export const NOTE_COLS = [
  { id: 'av', label: 'Audio/Visual' },
  { id: 'band', label: 'Band' },
  { id: 'vocals', label: 'Vocals' },
] as const;

export interface ServiceType { id: string; name: string; time: string; sort: number; active: boolean }
/** kind 'template' rows have no date; their title is the template's name. A dated plan's title is the Scheduler's topic for that date. */
export interface Plan { id: string; kind: 'plan' | 'template'; typeId: string; date: string; time: string; title: string; series: string; notes: string; createdAt: string; updatedBy: string; updatedAt: string }
/** length is in seconds; 0 = not set. */
export interface Item {
  id: string; planId: string; kind: ItemKind; title: string; length: number; person: string; notes: string; av: string; band: string; vocals: string;
  songId: string; key: string; link: string; sort: number; updatedBy: string; updatedAt: string;
}
/** A rehearsal, sound check, etc. offset = days from the service (-3 = Thursday before a Sunday). teams = Scheduler team ids; blank = everyone. */
export interface PlanTime { id: string; planId: string; label: string; offset: number; time: string; teams: string; updatedBy: string; updatedAt: string }
/** links: one per line, "Label | https://…". lastUsed: from Planning Center, for services before our own plans. */
export interface Song {
  id: string; title: string; artist: string; ccli: string; keys: string; bpm: string; length: number; themes: string; links: string; notes: string;
  lastUsed: string; active: boolean; createdAt: string; updatedBy: string; updatedAt: string;
}

export interface SvcDB {
  SvcTypes: ServiceType[];
  SvcPlans: Plan[];
  SvcItems: Item[];
  SvcTimes: PlanTime[];
  SvcSongs: Song[];
}

export function fromRawSvc(table: SvcTable, raw: RawRow) {
  const out = fromRawRow(SVC_SCHEMA[table], raw);
  if ('active' in SVC_SCHEMA[table] && (raw.active ?? '') === '') out.active = true;
  if (table === 'SvcPlans' && out.kind !== 'template') out.kind = 'plan';
  if (table === 'SvcItems' && !KINDS.some((k) => k.id === out.kind)) out.kind = 'item';
  return out;
}
export const toRawSvc = (table: SvcTable, obj: object) => toRawRow(SVC_SCHEMA[table], obj);

export const DEFAULT_TYPES: ServiceType[] = [
  { id: 'type_sunday', name: 'Sunday Service', time: '10:30', sort: 0, active: true },
  { id: 'type_christmas', name: 'Christmas Eve', time: '', sort: 1, active: true },
  { id: 'type_special', name: 'Special Service', time: '', sort: 2, active: true },
];
