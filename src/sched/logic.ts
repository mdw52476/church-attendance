// Scheduler rules: which dates to show, who's already serving, who's away, who can edit what, and
// the "Suggest people" fill.
import type { Person } from '../types';
import { addDays, displayName, fmtDate, parseDate, uid } from '../util';
import { FREQUENCIES, type Assignment, type Position, type RosterEntry, type SchedDB, type Team } from './schema';

export const personKeyOf = (p: Person) => p.id;
export const typedKey = (name: string) => 'n:' + name.trim().toLowerCase();

/** The Sunday on or after a date. */
export const sundayOnOrAfter = (d: string) => addDays(d, (7 - parseDate(d).getDay()) % 7);
export const isSunday = (d: string) => parseDate(d).getDay() === 0;

/** Sundays from a date, plus any special services in that span. */
export function serviceDates(db: SchedDB, from: string, weeks: number): string[] {
  const first = sundayOnOrAfter(from);
  const sundays = Array.from({ length: weeks }, (_, i) => addDays(first, i * 7));
  const last = addDays(sundays[sundays.length - 1], 6);
  const extra = db.SchedDates.filter((d) => d.extra && d.date >= from && d.date <= last).map((d) => d.date);
  return [...new Set([...sundays, ...extra])].sort();
}

export const shortDate = (d: string) => fmtDate(d, { month: 'numeric', day: 'numeric' });
export const longDate = (d: string) => fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' });

export const teamsOf = (db: SchedDB) => db.SchedTeams.filter((t) => t.active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
export const positionsOf = (db: SchedDB, teamId: string) =>
  db.SchedPositions.filter((p) => p.teamId === teamId && p.active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
/** Weekly teams (cleaning) only show on Sundays. */
export const teamsOnDate = (db: SchedDB, date: string) => teamsOf(db).filter((t) => t.kind === 'service' || isSunday(date));

export const assigned = (db: SchedDB, date: string, positionId: string) =>
  db.SchedAssign.filter((a) => a.date === date && a.positionId === positionId).sort((a, b) => a.name.localeCompare(b.name));

export function label(db: SchedDB, a: Pick<Assignment, 'teamId' | 'positionId'>) {
  const t = db.SchedTeams.find((x) => x.id === a.teamId);
  const p = db.SchedPositions.find((x) => x.id === a.positionId);
  if (!t) return p?.name ?? '';
  return p && p.name !== t.name ? `${t.name} · ${p.name}` : t.name;
}

const kindOf = (db: SchedDB, teamId: string) => db.SchedTeams.find((t) => t.id === teamId)?.kind ?? 'service';

/** Other things this person is scheduled for that day (Sunday jobs clash with Sunday jobs; weekly jobs with weekly jobs). */
export function alsoScheduled(db: SchedDB, list: Assignment[], date: string, personKey: string, teamId: string, exceptId = ''): string[] {
  const kind = kindOf(db, teamId);
  return list.filter((a) => a.date === date && a.personKey === personKey && a.id !== exceptId && kindOf(db, a.teamId) === kind).map((a) => label(db, a));
}

export function awayOn(db: SchedDB, personKey: string, date: string) {
  return db.SchedAway.find((w) => w.personKey === personKey && w.from <= date && (w.to || w.from) >= date);
}
export const awayText = (w: { from: string; to: string }) => (w.to && w.to !== w.from ? `Away ${shortDate(w.from)}–${shortDate(w.to)}` : `Away ${shortDate(w.from)}`);

/** Most recent date before `date` this person served on the team. */
export function lastServed(list: Assignment[], personKey: string, teamId: string, date: string) {
  return list
    .filter((a) => a.personKey === personKey && a.teamId === teamId && a.date < date)
    .map((a) => a.date)
    .sort()
    .pop();
}

/** Who can do what. Staff edit every team; coordinators edit their own teams. */
export interface Perms {
  name: string;
  staff: boolean;
  admin: boolean;
  teams: 'all' | Set<string>;
}
export const canEdit = (p: Perms, teamId: string) => p.teams === 'all' || p.teams.has(teamId);

export function adminNames(db: SchedDB, fallback: string[]) {
  const row = db.SchedConfig.find((c) => c.id === 'admins');
  return row ? row.value.split(';').map((s) => s.trim()).filter(Boolean) : fallback;
}
/** "Matt" or "Matt Wolford" both match the admin "Matt Wolford". */
export function nameMatches(signedIn: string, full: string) {
  const a = signedIn.trim().toLowerCase();
  const b = full.trim().toLowerCase();
  return !!a && (a === b || a === b.split(' ')[0]);
}

export interface Candidate {
  key: string;
  name: string;
  roster?: RosterEntry;
  /** on the roster for this position (or the whole team) */
  fits: boolean;
  also: string[];
  away?: string;
  last?: string;
}

export function rosterFor(db: SchedDB, teamId: string) {
  return db.SchedRoster.filter((r) => r.teamId === teamId && r.active).sort((a, b) => a.name.localeCompare(b.name));
}
export const rosterPositions = (r: RosterEntry) => r.positions.split(';').map((s) => s.trim()).filter(Boolean);
export const fitsPosition = (r: RosterEntry, positionId: string) => {
  const ps = rosterPositions(r);
  return !ps.length || ps.includes(positionId);
};

/** People to offer for a spot: the team roster first (best fits on top), with warnings. */
export function candidates(db: SchedDB, date: string, team: Team, pos: Position): Candidate[] {
  const taken = new Set(assigned(db, date, pos.id).map((a) => a.personKey));
  return rosterFor(db, team.id)
    .filter((r) => !taken.has(r.personKey))
    .map((r) => {
      const w = awayOn(db, r.personKey, date);
      return {
        key: r.personKey,
        name: r.name,
        roster: r,
        fits: fitsPosition(r, pos.id),
        also: alsoScheduled(db, db.SchedAssign, date, r.personKey, team.id),
        away: w ? awayText(w) : undefined,
        last: lastServed(db.SchedAssign, r.personKey, team.id, date),
      };
    })
    .sort((a, b) => Number(b.fits) - Number(a.fits) || Number(!!a.away || a.also.length > 0) - Number(!!b.away || b.also.length > 0) || (a.last ?? '').localeCompare(b.last ?? '') || a.name.localeCompare(b.name));
}

/** Warnings for someone who's already in a spot (shown on their name). */
export function warningsFor(db: SchedDB, a: Assignment): string[] {
  const out = alsoScheduled(db, db.SchedAssign, a.date, a.personKey, a.teamId, a.id).map((x) => 'Also on ' + x);
  const w = awayOn(db, a.personKey, a.date);
  if (w) out.push(awayText(w));
  return out;
}

export function newAssignment(date: string, team: Team, pos: Position, key: string, name: string): Assignment {
  return { id: uid('as'), date, teamId: team.id, positionId: pos.id, personKey: key, name, note: '', updatedBy: '', updatedAt: '', status: '', statusBy: '', statusAt: '' };
}

const days = (a: string, b: string) => Math.round(Math.abs(parseDate(a).getTime() - parseDate(b).getTime()) / 86400000);

/**
 * Fills open spots on the given dates and teams from each team's roster. Skips anyone away, already
 * serving that day, or served more recently than they asked for (twice a month = 2 weeks apart,
 * once a month = 4 weeks). Picks whoever has gone longest without serving on that team; "as needed"
 * people only when nobody else fits.
 */
export function suggest(db: SchedDB, dates: string[], teamIds: string[]): Assignment[] {
  const out: Assignment[] = [];
  const all = () => [...db.SchedAssign, ...out];
  for (const date of dates) {
    for (const team of teamsOnDate(db, date).filter((t) => teamIds.includes(t.id))) {
      for (const pos of positionsOf(db, team.id)) {
        const have = all().filter((a) => a.date === date && a.positionId === pos.id);
        let need = pos.slots > 0 ? pos.slots - have.length : have.length ? 0 : 1;
        if (need <= 0) continue;
        const roster = rosterFor(db, team.id).filter((r) => fitsPosition(r, pos.id));
        const ok = (r: RosterEntry) => {
          if (have.some((a) => a.personKey === r.personKey) || out.some((a) => a.date === date && a.positionId === pos.id && a.personKey === r.personKey)) return false;
          if (awayOn(db, r.personKey, date)) return false;
          if (alsoScheduled(db, all(), date, r.personKey, team.id).length) return false;
          const gap = FREQUENCIES.find((f) => f.id === r.frequency)?.gap ?? 28;
          return !all().some((a) => a.personKey === r.personKey && a.teamId === team.id && (a.date === date || days(a.date, date) < gap));
        };
        const score = (r: RosterEntry) => {
          const near = all()
            .filter((a) => a.personKey === r.personKey && a.teamId === team.id)
            .map((a) => days(a.date, date));
          return near.length ? Math.min(...near) : 9999;
        };
        for (const pass of [false, true]) {
          const pool = roster.filter((r) => (r.frequency === 'as_needed') === pass);
          while (need > 0) {
            const pick = pool.filter(ok).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))[0];
            if (!pick) break;
            out.push(newAssignment(date, team, pos, pick.personKey, pick.name));
            need--;
          }
        }
      }
    }
  }
  return out;
}

export const personName = (p: Person) => displayName(p);
