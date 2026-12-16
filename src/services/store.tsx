// Services planner data store (shared editing; see data/liveStore.tsx), who can edit, and demo data.
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { SheetsBackend } from '../data/sheetsBackend';
import { LocalBackend, createLiveStore, type LiveBackend } from '../data/liveStore';
import type { RawRow } from '../data/schema';
import { addDays, nowIso, todayStr } from '../util';
import { usePerms } from '../sched/store';
import { sundayOnOrAfter } from '../sched/logic';
import { DEFAULT_TYPES, SVC_SCHEMA, fromRawSvc, toRawSvc, type Item, type ItemKind, type Plan, type Song, type SvcDB, type SvcTable } from './schema';

const live = createLiveStore<SvcDB & Record<string, { id: string }[]>>({
  name: 'services',
  schema: SVC_SCHEMA,
  fromRaw: (t, r) => fromRawSvc(t as SvcTable, r),
  toRaw: (t, o) => toRawSvc(t as SvcTable, o),
});

export const useSvc = live.useLive;
export const DEMO_KEY = 'ca.demoServices';

/** What the page around Services gives it. */
export interface SvcUi {
  canEdit: boolean;
  toast(text: string, kind?: 'ok' | 'error'): void;
  navigate(path: string): void;
  /** Staff can look at what volunteers see. */
  setPreview?(on: boolean): void;
}
const UiCtx = createContext<SvcUi | null>(null);
export const SvcUiProvider = UiCtx.Provider;
export function useUi() {
  const v = useContext(UiCtx);
  if (!v) throw new Error('services: used outside its provider');
  return v;
}

export function SvcProvider({ demo, sheetId, backend: given, active, onError, children }: { demo: boolean; sheetId: string; backend?: LiveBackend; active: boolean; onError: (msg: string) => void; children: ReactNode }) {
  const backend = useMemo<LiveBackend | null>(
    () => given ?? (demo ? new LocalBackend(DEMO_KEY, live.tables, demoSample) : sheetId ? new SheetsBackend(sheetId, SVC_SCHEMA) : null),
    [demo, sheetId, given],
  );
  return (
    <live.Provider backend={backend} active={active} onError={onError}>
      {!given && <SeedTypes />}
      {children}
    </live.Provider>
  );
}

/** Staff and the Worship coordinator edit plans and songs; everyone else looks. */
export function useCanEditServices() {
  const perms = usePerms();
  return perms.teams === 'all' || perms.teams.has('team_worship');
}

/** First time staff open Services: add the starting service types (fixed ids, so two people at once don't make doubles). */
function SeedTypes() {
  const { db, ready, saveMany } = useSvc();
  const can = useCanEditServices();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current || db.SvcTypes.length || !can) return;
    done.current = true;
    saveMany('SvcTypes', DEFAULT_TYPES).catch(() => {});
  }, [ready, db.SvcTypes.length, can, saveMany]);
  return null;
}

// ---------------- demo sample ----------------

type Line = [ItemKind, string, Partial<Item>?];
const SUNDAY: Line[] = [
  ['header', 'Welcome & Announcements'],
  ['item', 'Welcome Video'],
  ['header', 'Worship Through Music'],
  ['song', 'Song 1'],
  ['song', 'Song 2'],
  ['song', 'Song 3'],
  ['header', 'Prayer & Offering'],
  ['item', 'Prayer'],
  ['item', 'Offering'],
  ['item', 'Announcements'],
  ['header', 'Message'],
  ['item', 'Sermon'],
  ['song', 'Closing Song'],
  ['header', 'Closing'],
  ['item', 'Announcements & Dismissal'],
];

function demoSample(): Record<string, RawRow[]> {
  const raw = (t: SvcTable, rows: object[]) => rows.map((r) => toRawSvc(t, r));
  const sun = sundayOnOrAfter(todayStr());
  const song = (id: string, title: string, artist: string, keys: string, bpm: string, length: number, lastUsed: string, ccli = ''): Song => ({
    id,
    title,
    artist,
    ccli,
    keys,
    bpm,
    length,
    themes: '',
    links: `Chart | https://drive.google.com/drive/my-drive\nRecording | https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' ' + artist)}`,
    notes: '',
    lastUsed,
    active: true,
    createdAt: nowIso(),
    updatedBy: 'Demo',
    updatedAt: '',
  });
  const songs = [
    song('so_1', '10,000 Reasons (Bless The Lord)', 'Matt Redman', 'C, E', '72.5', 265, addDays(sun, -119), '6016351'),
    song('so_2', 'A Thousand Hallelujahs', 'Brooke Ligertwood', 'A, B, E, G', '68', 300, addDays(sun, -35)),
    song('so_3', 'All Hail King Jesus', 'Jeremy Riddle', 'G', '74', 330, addDays(sun, -261)),
    song('so_4', 'Amazing Grace (My Chains Are Gone)', 'Chris Tomlin', 'C, D', '63', 285, addDays(sun, -112)),
    song('so_5', 'Great Are You Lord', 'All Sons & Daughters', 'A', '72', 295, '', '6460220'),
    song('so_6', 'Joy To The World (Joyful Joyful)', 'Phil Wickham', 'A', '124', 251, ''),
    song('so_7', 'O Come All Ye Faithful', 'Jeremy Riddle', 'D', '70', 300, ''),
  ];
  const plan = (id: string, p: Partial<Plan>): Plan => ({ id, kind: 'plan', typeId: 'type_sunday', date: '', time: '10:30', title: '', series: '', notes: '', createdAt: nowIso(), updatedBy: 'Demo', updatedAt: '', ...p });
  const items: Item[] = [];
  const order = (planId: string, lines: Line[]) =>
    lines.forEach(([kind, title, more], i) =>
      items.push({ id: `it_${planId}_${i}`, planId, kind, title, length: 0, person: '', notes: '', av: '', band: '', vocals: '', songId: '', key: '', link: '', sort: i + 1, updatedBy: 'Demo', updatedAt: '', ...more }),
    );
  order('tp_sunday', SUNDAY);
  order('tp_christmas', [['header', 'Welcome'], ['item', 'Welcome'], ['song', 'Song 1'], ['item', 'Scripture Reading'], ['song', 'Song 2'], ['item', 'Message'], ['header', 'Candle Lighting'], ['song', 'Silent Night'], ['item', 'Benediction']]);
  order('tp_friday', [['header', 'Gathering'], ['item', 'Welcome & Prayer'], ['song', 'Song 1'], ['header', 'The Cross'], ['item', 'Scripture Reading'], ['song', 'Song 2'], ['item', 'Message'], ['item', 'Communion']]);
  order('pl_prev', [
    ['header', 'Welcome & Announcements'],
    ['item', 'Welcome Video', { length: 120 }],
    ['item', 'Announcements', { person: 'Tonya', length: 240 }],
    ['header', 'Worship Through Music'],
    ['song', '', { songId: 'so_6', key: 'A', length: 251, person: 'Brandon' }],
    ['song', '', { songId: 'so_5', key: 'A', length: 295, person: 'Brandon' }],
    ['item', 'Advent Reading', { length: 180, person: 'John & Carrie' }],
    ['header', 'Message'],
    ['item', 'Sermon', { length: 2100, person: 'Matt' }],
    ['header', 'Closing'],
    ['item', 'Announcements & Dismissal', { length: 180 }],
  ]);
  order('pl_this', [
    ['header', 'Welcome & Announcements'],
    ['item', 'Welcome Video', { av: 'Lights down' }],
    ['item', 'Announcements', { person: 'Tonya', av: 'Host mic' }],
    ['item', 'Video & Offering'],
    ['header', 'Worship Through Music'],
    ['song', 'Song 1', { person: 'Brandon' }],
    ['item', 'Advent Reading', { person: 'John & Carrie', av: '2 handheld mics' }],
    ['song', '', { songId: 'so_5', key: 'A', length: 295, person: 'Brandon', notes: 'Offerings will be brought up during this song.\nBrandon will pray afterward', band: 'Soft out, keys only', vocals: 'Ramiah on verse 2' }],
    ['header', 'Specials'],
    ['item', 'Kids Performance', { notes: 'Hark! The Herald Angels Sing\nKids then go to Kids Church' }],
    ['header', 'Message'],
    ['item', 'Sermon', { person: 'Matt' }],
    ['song', '', { songId: 'so_7', key: 'D', length: 300, person: 'Emily K' }],
    ['header', 'Closing'],
    ['item', 'Announcements & Dismissal'],
  ]);
  const next = [1, 2, 3].map((n) => ({ id: 'pl_n' + n, date: addDays(sun, 7 * n) }));
  next.forEach((n) => order(n.id, SUNDAY));
  const time = (planId: string, i: number, label: string, offset: number, t: string, teams: string) => ({ id: `tm_${planId}_${i}`, planId, label, offset, time: t, teams, updatedBy: 'Demo', updatedAt: '' });
  return {
    SvcTypes: raw('SvcTypes', DEFAULT_TYPES),
    SvcPlans: raw('SvcPlans', [
      plan('tp_sunday', { kind: 'template', title: 'Sunday Morning' }),
      plan('tp_christmas', { kind: 'template', title: 'Christmas Eve', typeId: 'type_christmas', time: '18:00' }),
      plan('tp_friday', { kind: 'template', title: 'Good Friday', typeId: 'type_special', time: '19:00' }),
      plan('pl_prev', { date: addDays(sun, -7), series: 'Advent' }),
      plan('pl_this', { date: sun, series: 'Advent' }),
      ...next.map((n) => plan(n.id, { date: n.date })),
    ]),
    SvcItems: raw('SvcItems', items),
    SvcTimes: raw(
      'SvcTimes',
      ['tp_sunday', 'pl_this', ...next.map((n) => n.id)].flatMap((p) => [time(p, 1, 'Rehearsal', -3, '18:30', 'team_worship'), time(p, 2, 'Sound check', 0, '09:00', 'team_worship; team_media')]),
    ),
    SvcSongs: raw('SvcSongs', songs),
  };
}
