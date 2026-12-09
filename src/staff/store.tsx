// Staff Meetings data store. Several staff edit at once, so:
//  • edits to an existing row write only the fields that changed (patch), and
//  • the data refreshes from the sheet every 20 seconds while the Staff part is open, without
//    disturbing a field someone is typing in (see AutoText) or rows that are still saving.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RawRow } from '../data/schema';
import { SheetsBackend } from '../data/sheetsBackend';
import { AuthError } from '../data/googleAuth';
import { holdUpdates } from '../update';
import { nowIso } from '../util';
import { MemoryBackend } from './memoryBackend';
import { STAFF_SCHEMA, STAFF_TABLES, fromRawStaff, toRawStaff, type StaffDB, type StaffTable } from './schema';

interface StaffBackend {
  init(): Promise<void>;
  loadAll(): Promise<Record<string, RawRow[]>>;
  upsert(table: string, rows: RawRow[]): Promise<void>;
  patch(table: string, row: RawRow, fields: string[]): Promise<void>;
  remove(table: string, ids: string[]): Promise<void>;
  userEmail(): string;
}

const EMPTY: StaffDB = { Meetings: [], Prayer: [], Tasks: [], Assignees: [], Schedule: [], Dates: [] };
type Row<T extends StaffTable> = StaffDB[T][number];

interface StaffValue {
  db: StaffDB;
  ready: boolean;
  loading: boolean;
  error: string;
  saving: boolean;
  configured: boolean;
  user: string;
  reload(quiet?: boolean): Promise<void>;
  /** Saves a row. For an existing row pass the fields that changed; only those are written. */
  save<T extends StaffTable>(table: T, row: Row<T>, fields?: (keyof Row<T>)[]): Promise<void>;
  saveMany<T extends StaffTable>(table: T, rows: Row<T>[]): Promise<void>;
  remove(table: StaffTable, id: string): Promise<void>;
}

const Ctx = createContext<StaffValue | null>(null);
export function useStaff() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStaff outside provider');
  return v;
}

function parse(raw: Record<string, RawRow[]>): StaffDB {
  const out = {} as Record<StaffTable, unknown[]>;
  for (const t of STAFF_TABLES) out[t] = (raw[t] ?? []).filter((r) => r.id).map((r) => fromRawStaff(t, r));
  return out as unknown as StaffDB;
}

export function StaffProvider({ demo, sheetId, active, onError, children }: { demo: boolean; sheetId: string; active: boolean; onError: (msg: string) => void; children: ReactNode }) {
  const backend = useMemo<StaffBackend | null>(() => (demo ? new MemoryBackend() : sheetId ? new SheetsBackend(sheetId, STAFF_SCHEMA) : null), [demo, sheetId]);
  const [db, setDb] = useState<StaffDB>(EMPTY);
  const dbRef = useRef(db);
  dbRef.current = db;
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(new Map<string, number>()); // "table:id" → writes in flight
  const inited = useRef(false);

  const reload = useCallback(
    async (quiet = false) => {
      if (!backend) return;
      if (!quiet) setLoading(true);
      try {
        if (!inited.current) {
          await backend.init();
          inited.current = true;
        }
        const fresh = parse(await backend.loadAll());
        // keep our own unsaved rows until their writes finish
        setDb((cur) => {
          if (!pending.current.size) return fresh;
          const next = { ...fresh } as Record<StaffTable, { id: string }[]>;
          for (const t of STAFF_TABLES) {
            const mine = (cur[t] as { id: string }[]).filter((r) => pending.current.has(`${t}:${r.id}`));
            if (!mine.length) continue;
            const ids = new Set(mine.map((r) => r.id));
            next[t] = [...next[t].filter((r) => !ids.has(r.id)), ...mine];
          }
          return next as unknown as StaffDB;
        });
        setError('');
        setReady(true);
      } catch (e) {
        if (!quiet) setError((e as Error).message);
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [backend],
  );

  // first load when the Staff part is opened; then refresh every 20s while it's open and visible
  useEffect(() => {
    if (!active || !backend) return;
    if (!ready) reload();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && !pending.current.size) reload(true);
    }, 20000);
    const vis = () => document.visibilityState === 'visible' && ready && reload(true);
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [active, backend, ready, reload]);

  useEffect(() => {
    holdUpdates('staff-saving', saving > 0);
    return () => holdUpdates('staff-saving', false);
  }, [saving]);

  const write = useCallback(
    (keys: string[], fn: () => Promise<void>) => {
      setSaving((s) => s + 1);
      keys.forEach((k) => pending.current.set(k, (pending.current.get(k) ?? 0) + 1));
      const p = queue.current.then(fn, fn);
      queue.current = p.catch(() => {});
      return p
        .catch((e) => {
          onError(e instanceof AuthError ? 'Your sign-in expired. Please refresh.' : (e as Error).message || "Couldn't save");
          throw e;
        })
        .finally(() => {
          keys.forEach((k) => {
            const n = (pending.current.get(k) ?? 1) - 1;
            if (n <= 0) pending.current.delete(k);
            else pending.current.set(k, n);
          });
          setSaving((s) => s - 1);
        });
    },
    [onError],
  );

  const value = useMemo<StaffValue>(() => {
    const put = <T extends StaffTable>(table: T, rows: Row<T>[]) =>
      setDb((d) => {
        const list = d[table] as Row<T>[];
        const ids = new Map(rows.map((r) => [r.id, r]));
        const next = list.map((r) => ids.get(r.id) ?? r);
        for (const r of rows) if (!list.some((x) => x.id === r.id)) next.push(r);
        return { ...d, [table]: next };
      });
    return {
      db,
      ready,
      loading,
      error,
      saving: saving > 0,
      configured: !!backend,
      user: backend?.userEmail() ?? '',
      reload,
      save: async (table, row, fields) => {
        if (!backend) return;
        const isNew = !(dbRef.current[table] as { id: string }[]).some((r) => r.id === row.id);
        const stamped = { ...row } as Record<string, unknown>;
        const f = (fields as string[] | undefined) ? [...(fields as string[])] : undefined;
        if ('updatedAt' in STAFF_SCHEMA[table]) {
          stamped.updatedAt = nowIso();
          stamped.updatedBy = backend.userEmail();
          f?.push('updatedAt', 'updatedBy');
        }
        put(table, [stamped as unknown as Row<typeof table>]);
        const raw = toRawStaff(table, stamped);
        await write([`${table}:${row.id}`], () => (isNew || !f ? backend.upsert(table, [raw]) : backend.patch(table, raw, f)));
      },
      saveMany: async (table, rows) => {
        if (!backend || !rows.length) return;
        put(table, rows);
        await write(
          rows.map((r) => `${table}:${r.id}`),
          () => backend.upsert(table, rows.map((r) => toRawStaff(table, r))),
        );
      },
      remove: async (table, id) => {
        if (!backend) return;
        setDb((d) => ({ ...d, [table]: (d[table] as { id: string }[]).filter((r) => r.id !== id) }));
        await write([`${table}:${id}`], () => backend.remove(table, [id]));
      },
    };
  }, [db, ready, loading, error, saving, backend, reload, write]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
