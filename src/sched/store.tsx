// Scheduler data store (shared editing; see data/liveStore.tsx) and who-can-do-what.
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { SheetsBackend } from '../data/sheetsBackend';
import { LocalBackend, createLiveStore, type LiveBackend } from '../data/liveStore';
import { getCoordinatorId, getRole } from '../data/googleAuth';
import type { RawRow } from '../data/schema';
import { addDays, todayStr } from '../util';
import { DEFAULT_ADMINS, SCHED_SCHEMA, defaultTeams, fromRawSched, toRawSched, type SchedDB, type SchedTable } from './schema';
import { adminNames, nameMatches, sundayOnOrAfter, typedKey, type Perms } from './logic';

const live = createLiveStore<SchedDB & Record<string, { id: string }[]>>({
  name: 'sched',
  schema: SCHED_SCHEMA,
  fromRaw: (t, r) => fromRawSched(t as SchedTable, r),
  toRaw: (t, o) => toRawSched(t as SchedTable, o),
});

export const useSched = live.useLive;
export const DEMO_KEY = 'ca.demoSched';

export function SchedProvider({ demo, sheetId, backend: given, active, onError, children }: { demo: boolean; sheetId: string; backend?: LiveBackend; active: boolean; onError: (msg: string) => void; children: ReactNode }) {
  const backend = useMemo<LiveBackend | null>(
    () => given ?? (demo ? new LocalBackend(DEMO_KEY, live.tables, demoSample) : sheetId ? new SheetsBackend(sheetId, SCHED_SCHEMA) : null),
    [demo, sheetId, given],
  );
  return (
    <live.Provider backend={backend} active={active} onError={onError}>
      {!given && <SeedTeams />}
      {children}
    </live.Provider>
  );
}

/** First time staff open the Scheduler: add the starting teams and positions. */
function SeedTeams() {
  const { db, ready, saveMany } = useSched();
  const perms = usePerms();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current || db.SchedTeams.length || !perms.staff) return;
    done.current = true;
    const { teams, positions } = defaultTeams();
    saveMany('SchedTeams', teams).then(() => saveMany('SchedPositions', positions));
  }, [ready, db.SchedTeams.length, perms.staff, saveMany]);
  return null;
}

/** Staff (and the demo, and Google sign-in on your own computer) edit every team; coordinators edit their own. */
export function usePerms(): Perms {
  const { db, user } = useSched();
  return useMemo(() => {
    const role = getRole();
    if (role === 'coordinator' && user !== 'Demo') {
      const me = db.SchedCoordinators.find((c) => c.id === getCoordinatorId() && c.active);
      return { name: user, staff: false, admin: false, teams: new Set(me ? me.teams.split(';').map((s) => s.trim()).filter(Boolean) : []) };
    }
    if (role === 'team' && user !== 'Demo') return { name: user, staff: false, admin: false, teams: new Set() };
    const admins = adminNames(db, DEFAULT_ADMINS);
    const admin = role === 'local' || user === 'Demo' || admins.some((a) => nameMatches(user, a));
    return { name: user, staff: true, admin, teams: 'all' };
  }, [db, user]);
}

// ---------------- demo sample ----------------

function demoSample(): Record<string, RawRow[]> {
  const { teams, positions } = defaultTeams();
  const raw = (t: SchedTable, rows: object[]) => rows.map((r) => toRawSched(t, r));
  const sun = sundayOnOrAfter(todayStr());
  const next = addDays(sun, 7);
  const roster: [string, string, string[], string][] = [
    ['team_service', 'Kimm', ['pos_service_1'], 'monthly'],
    ['team_service', 'Tonya', ['pos_service_1', 'pos_service_3'], 'monthly'],
    ['team_service', 'Matt', ['pos_service_2'], 'weekly'],
    ['team_service', 'Schmidt family', ['pos_service_3'], 'monthly'],
    ['team_worship', 'Brandon', ['pos_worship_1', 'pos_worship_3'], 'weekly'],
    ['team_worship', 'Ramiah', ['pos_worship_1', 'pos_worship_2'], 'twice'],
    ['team_worship', 'Tara', ['pos_worship_2', 'pos_worship_3'], 'twice'],
    ['team_worship', 'Emily K', ['pos_worship_2'], 'monthly'],
    ['team_worship', 'Annika', ['pos_worship_2'], 'monthly'],
    ['team_media', 'Nick', ['pos_media_1'], 'twice'],
    ['team_media', 'Nadine', ['pos_media_1'], 'twice'],
    ['team_media', 'John', ['pos_media_1', 'pos_media_2'], 'twice'],
    ['team_media', 'Mike', ['pos_media_2'], 'twice'],
    ['team_media', 'Caleb', ['pos_media_2'], 'twice'],
    ['team_media', 'Bre', ['pos_media_3'], 'weekly'],
    ['team_kids', 'Tonya', ['pos_kids_1'], 'monthly'],
    ['team_kids', 'Annika', ['pos_kids_1'], 'monthly'],
    ['team_kids', 'Kimm', ['pos_kids_1'], 'monthly'],
    ['team_kids', 'Kaitlyn', ['pos_kids_2'], 'monthly'],
    ['team_kids', 'Vicki', ['pos_kids_2'], 'monthly'],
    ['team_kids', 'Keelyn', ['pos_kids_2'], 'twice'],
    ['team_nursery', 'Nelle', [], 'monthly'],
    ['team_nursery', 'Carrie', [], 'monthly'],
    ['team_nursery', 'Ashley', [], 'monthly'],
    ['team_nursery', 'Madison', [], 'monthly'],
    ['team_cleaning', 'Reed family', [], 'monthly'],
    ['team_cleaning', 'Schmidt family', [], 'monthly'],
    ['team_cleaning', 'Hart family', [], 'monthly'],
  ];
  const as = (i: number, date: string, teamId: string, positionId: string, name: string, status = '') => ({ id: `as_demo${i}`, date, teamId, positionId, personKey: typedKey(name), name, note: '', updatedBy: 'Demo', updatedAt: '', status, statusBy: status && 'Demo', statusAt: '' });
  return {
    SchedTeams: raw('SchedTeams', teams),
    SchedPositions: raw('SchedPositions', positions),
    SchedRoster: raw(
      'SchedRoster',
      roster.map(([teamId, name, pos, frequency], i) => ({ id: `ro_demo${i}`, teamId, personKey: typedKey(name), name, positions: pos.join('; '), frequency, notes: '', active: true })),
    ),
    SchedAway: raw('SchedAway', [{ id: 'aw_demo1', personKey: typedKey('Kaitlyn'), name: 'Kaitlyn', from: addDays(sun, -2), to: addDays(sun, 3), note: 'Out of town', updatedBy: 'Demo', updatedAt: '' }]),
    SchedAssign: raw('SchedAssign', [
      as(1, sun, 'team_service', 'pos_service_1', 'Tonya'),
      as(2, sun, 'team_service', 'pos_service_2', 'Matt', 'confirmed'),
      as(3, sun, 'team_worship', 'pos_worship_1', 'Brandon', 'confirmed'),
      as(4, sun, 'team_worship', 'pos_worship_2', 'Ramiah'),
      as(5, sun, 'team_media', 'pos_media_1', 'Nick'),
      as(6, sun, 'team_media', 'pos_media_2', 'Mike'),
      as(7, sun, 'team_kids', 'pos_kids_1', 'Tonya'),
      as(8, sun, 'team_kids', 'pos_kids_2', 'Kaitlyn'),
      as(9, sun, 'team_nursery', 'pos_nursery_1', 'Nelle', 'confirmed'),
      as(10, sun, 'team_nursery', 'pos_nursery_1', 'Carrie'),
      as(11, sun, 'team_cleaning', 'pos_cleaning_1', 'Reed family'),
      as(12, next, 'team_service', 'pos_service_2', 'Matt'),
      as(13, next, 'team_media', 'pos_media_1', 'John'),
    ]),
    SchedDates: raw('SchedDates', [{ id: 'sd_' + sun, date: sun, title: 'Advent 3', notes: '', extra: false, updatedBy: 'Demo', updatedAt: '' }]),
    SchedCoordinators: [],
    SchedConfig: [],
  };
}
