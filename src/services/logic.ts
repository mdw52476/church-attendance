// Services planner rules: ordering, lengths and clock times, song use, and copying plans.
import { addDays, fmtDate, uid } from '../util';
import type { SchedDB } from '../sched/schema';
import { assigned, positionsOf, teamsOnDate } from '../sched/logic';
import type { Item, ItemKind, Plan, PlanTime, Song, SvcDB } from './schema';

export const itemsOf = (db: SvcDB, planId: string) => db.SvcItems.filter((i) => i.planId === planId).sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
export const timesOf = (db: SvcDB, planId: string) => db.SvcTimes.filter((t) => t.planId === planId).sort((a, b) => a.offset - b.offset || a.time.localeCompare(b.time));
export const datedPlans = (db: SvcDB) => db.SvcPlans.filter((p) => p.kind === 'plan' && p.date).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
export const templatesOf = (db: SvcDB) => db.SvcPlans.filter((p) => p.kind === 'template').sort((a, b) => a.title.localeCompare(b.title));
export const typesOf = (db: SvcDB) => db.SvcTypes.filter((t) => t.active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
export const typeName = (db: SvcDB, p: Plan) => db.SvcTypes.find((t) => t.id === p.typeId)?.name ?? 'Service';
/** A plan's title: the topic the Scheduler has for that date (templates have their own name). */
export const planTitle = (sched: SchedDB, p: Plan) => (p.kind === 'template' ? p.title : sched.SchedDates.find((d) => d.date === p.date)?.title || p.title);
export const songOf = (db: SvcDB, i: Pick<Item, 'songId'>) => (i.songId ? db.SvcSongs.find((s) => s.id === i.songId) : undefined);

// ---- lengths and times ----

/** "4:11" → 251, "5" → 300 (minutes), "1:02:00" → 3720. Blank → 0. Anything else → null. */
export function parseLength(s: string): number | null {
  const t = s.trim();
  if (!t) return 0;
  if (!/^\d{1,3}(:[0-5]\d){0,2}$/.test(t)) return null;
  const p = t.split(':').map(Number);
  if (p.length === 1) return p[0] * 60;
  return p.reduce((n, x) => n * 60 + x, 0);
}
export function fmtLength(sec: number) {
  if (!sec) return '';
  const r = Math.round(sec);
  const h = Math.floor(r / 3600);
  const m = Math.floor((r % 3600) / 60);
  const s = String(r % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
/** "10:30" → "10:30 AM" */
export function fmtClock(hhmm: string, addSec = 0) {
  if (!/^\d{1,2}:\d{2}$/.test(hhmm)) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const t = Math.floor((h * 3600 + m * 60 + addSec) / 60) % 1440;
  const H = Math.floor(t / 60);
  return `${H % 12 || 12}:${String(t % 60).padStart(2, '0')} ${H < 12 ? 'AM' : 'PM'}`;
}

/**
 * Total length, and a start time for each item. Start times only appear once every item has a
 * length; with some missing they'd be wrong.
 */
export function timing(items: Item[], start: string) {
  const timed = items.filter((i) => i.kind !== 'header');
  const total = timed.reduce((n, i) => n + i.length, 0);
  const complete = timed.length > 0 && timed.every((i) => i.length > 0);
  const starts = new Map<string, string>();
  if (complete && start) {
    let at = 0;
    for (const i of timed) {
      starts.set(i.id, fmtClock(start, at));
      at += i.length;
    }
  }
  return { total, complete, starts, end: complete && start ? fmtClock(start, total) : '' };
}

export const timeDate = (p: Plan, t: PlanTime) => (p.date ? addDays(p.date, t.offset) : '');
export function timeDay(p: Plan, t: PlanTime) {
  if (p.date) return fmtDate(timeDate(p, t), { weekday: 'short', month: 'numeric', day: 'numeric' });
  const n = Math.abs(t.offset);
  return n === 0 ? 'Service day' : `${n} day${n === 1 ? '' : 's'} ${t.offset < 0 ? 'before' : 'after'}`;
}
export const splitIds = (s: string) => s.split(';').map((x) => x.trim()).filter(Boolean);

// ---- ordering ----

/** A sort value that puts something before `beforeId` (or at the end), so only the moved row has to be saved. */
export function sortBefore(list: Item[], beforeId: string | null, movingId = '') {
  const rest = list.filter((i) => i.id !== movingId);
  const at = beforeId ? rest.findIndex((i) => i.id === beforeId) : -1;
  if (at < 0) return (rest.length ? rest[rest.length - 1].sort : 0) + 1;
  return at === 0 ? rest[0].sort - 1 : (rest[at - 1].sort + rest[at].sort) / 2;
}

export function newItem(planId: string, kind: ItemKind, sort: number, more: Partial<Item> = {}): Item {
  return { id: uid('it'), planId, kind, title: '', length: 0, person: '', notes: '', av: '', band: '', vocals: '', songId: '', key: '', link: '', sort, updatedBy: '', updatedAt: '', ...more };
}

/** Copies of a plan's (or template's) order and times for another plan, placed after whatever is already there. */
export function copyContents(db: SvcDB, fromId: string, toId: string) {
  const have = itemsOf(db, toId);
  let sort = have.length ? have[have.length - 1].sort : 0;
  const items = itemsOf(db, fromId).map((i) => ({ ...i, id: uid('it'), planId: toId, sort: ++sort }));
  const old = timesOf(db, toId);
  const times = timesOf(db, fromId)
    .filter((t) => !old.some((o) => o.label === t.label && o.offset === t.offset && o.time === t.time))
    .map((t) => ({ ...t, id: uid('tm'), planId: toId }));
  return { items, times };
}

// ---- songs ----

/** Every date a song is on a plan, oldest first. */
export function songDates(db: SvcDB): Map<string, string[]> {
  const date = new Map(db.SvcPlans.filter((p) => p.kind === 'plan' && p.date).map((p) => [p.id, p.date]));
  const out = new Map<string, string[]>();
  for (const i of db.SvcItems) {
    const d = i.songId && date.get(i.planId);
    if (!d) continue;
    const l = out.get(i.songId);
    if (!l) out.set(i.songId, [d]);
    else if (!l.includes(d)) l.push(d);
  }
  for (const l of out.values()) l.sort();
  return out;
}
/** Most recent date, including planned ones. */
export function lastUsed(s: Song, dates: Map<string, string[]>) {
  const d = dates.get(s.id);
  const last = d?.[d.length - 1] ?? '';
  return last > s.lastUsed ? last : s.lastUsed;
}

export interface SongLink { label: string; url: string }
/** Only real web links are ever shown as links. */
export function safeUrl(u: string): string {
  const t = u.trim();
  if (!t) return '';
  const full = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : 'https://' + t;
  try {
    const p = new URL(full);
    return (p.protocol === 'https:' || p.protocol === 'http:') && p.hostname.includes('.') ? p.href : '';
  } catch {
    return '';
  }
}
export function parseLinks(s: string): SongLink[] {
  return s
    .split('\n')
    .map((l) => {
      const i = l.indexOf(' | ');
      return { label: i >= 0 ? l.slice(0, i).trim() : '', url: (i >= 0 ? l.slice(i + 3) : l).trim() };
    })
    .filter((l) => l.url);
}
export const joinLinks = (ls: SongLink[]) =>
  ls
    .filter((l) => l.url.trim())
    .map((l) => {
      const label = l.label.replace(/[|\n]/g, ' ').trim();
      return (label ? label + ' | ' : '') + l.url.trim();
    })
    .join('\n');
/** The song's page on SongSelect (CCLI's site, where people sign in with the church's own account). '' without a CCLI number. */
export function songSelectUrl(ccli: string): string {
  const n = ccli.replace(/[\s#]/g, '').replace(/^ccli/i, '');
  return /^\d{1,9}$/.test(n) ? 'https://songselect.ccli.com/songs/' + n : '';
}
export function linkLabel(l: SongLink) {
  if (l.label) return l.label;
  if (/youtu/.test(l.url)) return 'YouTube';
  if (/spotify/.test(l.url)) return 'Spotify';
  if (/(drive|docs)\.google/.test(l.url)) return 'Chart';
  return 'Link';
}

// ---- people (from the Scheduler) ----

/** Who's serving on a date, by team and position. */
export function servingOn(sched: SchedDB, date: string) {
  return teamsOnDate(sched, date)
    .filter((t) => t.kind === 'service')
    .map((team) => ({ team, spots: positionsOf(sched, team.id).map((pos) => ({ pos, people: assigned(sched, date, pos.id) })) }))
    .filter((g) => g.spots.length);
}
/** Names to offer for an item: people serving that day first, then everyone on a team. */
export function nameOptions(sched: SchedDB, date: string) {
  const today = sched.SchedAssign.filter((a) => date && a.date === date).map((a) => a.name);
  return [...new Set([...today.sort(), ...sched.SchedRoster.filter((r) => r.active).map((r) => r.name).sort()])];
}
