// A shared-editing data store over one Google Sheet (or the demo's local copy). Used by Staff Meetings
// and the Scheduler, where several people edit at once:
//  • edits to an existing row write only the fields that changed (patch),
//  • writes go out one at a time, in order, and
//  • the data refreshes from the sheet every 20 seconds while that part is open, without disturbing
//    rows that are still saving.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FieldType, RawRow } from './schema';
import { AuthError } from './googleAuth';
import { holdUpdates } from '../update';
import { nowIso } from '../util';

export interface LiveBackend {
  init(): Promise<void>;
  loadAll(): Promise<Record<string, RawRow[]>>;
  upsert(table: string, rows: RawRow[]): Promise<void>;
  patch(table: string, row: RawRow, fields: string[]): Promise<void>;
  remove(table: string, ids: string[]): Promise<void>;
  userEmail(): string;
}

type AnyDB = Record<string, { id: string }[]>;

export interface LiveValue<DB extends AnyDB> {
  db: DB;
  ready: boolean;
  loading: boolean;
  error: string;
  saving: boolean;
  configured: boolean;
  user: string;
  reload(quiet?: boolean): Promise<void>;
  /** Saves a row. For an existing row pass the fields that changed; only those are written. */
  /** byField: put who saved it there, and leave updatedBy/updatedAt alone. */
  save<T extends keyof DB & string>(table: T, row: DB[T][number], fields?: (keyof DB[T][number])[], byField?: keyof DB[T][number]): Promise<void>;
  saveMany<T extends keyof DB & string>(table: T, rows: DB[T][number][]): Promise<void>;
  remove(table: keyof DB & string, id: string): Promise<void>;
  removeMany(table: keyof DB & string, ids: string[]): Promise<void>;
}

/** Reads a sheet row into a typed object (bools, numbers), and back. */
export function fromRawRow(cols: Record<string, FieldType>, raw: RawRow): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  for (const [k, t] of Object.entries(cols)) {
    const v = raw[k] ?? '';
    out[k] = t === 'bool' ? v === 'TRUE' || v === 'true' || v === '1' : t === 'number' ? Number(v) || 0 : String(v);
  }
  return out;
}
export function toRawRow(cols: Record<string, FieldType>, obj: object): RawRow {
  const out: RawRow = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) out[k] = cols[k] === 'bool' ? (v ? 'TRUE' : 'FALSE') : v == null ? '' : String(v);
  return out;
}

export function createLiveStore<DB extends AnyDB>(opts: {
  name: string;
  schema: Record<keyof DB & string, Record<string, FieldType>>;
  fromRaw: (table: keyof DB & string, raw: RawRow) => unknown;
  toRaw: (table: keyof DB & string, obj: object) => RawRow;
}) {
  const tables = Object.keys(opts.schema) as (keyof DB & string)[];
  const empty = () => Object.fromEntries(tables.map((t) => [t, []])) as unknown as DB;
  const Ctx = createContext<LiveValue<DB> | null>(null);

  function useLive() {
    const v = useContext(Ctx);
    if (!v) throw new Error(`${opts.name}: used outside its provider`);
    return v;
  }

  function parse(raw: Record<string, RawRow[]>): DB {
    const out = {} as Record<string, unknown[]>;
    for (const t of tables) out[t] = (raw[t] ?? []).filter((r) => r.id).map((r) => opts.fromRaw(t, r));
    return out as unknown as DB;
  }

  function Provider({ backend, active, onError, children }: { backend: LiveBackend | null; active: boolean; onError: (msg: string) => void; children: ReactNode }) {
    const [db, setDb] = useState<DB>(empty);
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
            const next = { ...fresh } as AnyDB;
            for (const t of tables) {
              const mine = cur[t].filter((r) => pending.current.has(`${t}:${r.id}`));
              if (!mine.length) continue;
              const ids = new Set(mine.map((r) => r.id));
              next[t] = [...next[t].filter((r) => !ids.has(r.id)), ...mine];
            }
            return next as DB;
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
      holdUpdates(opts.name + '-saving', saving > 0);
      return () => holdUpdates(opts.name + '-saving', false);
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

    const value = useMemo<LiveValue<DB>>(() => {
      const put = (table: string, rows: { id: string }[]) =>
        setDb((d) => {
          const list = (d as AnyDB)[table];
          const ids = new Map(rows.map((r) => [r.id, r]));
          const next = list.map((r) => ids.get(r.id) ?? r);
          for (const r of rows) if (!list.some((x) => x.id === r.id)) next.push(r);
          return { ...d, [table]: next };
        });
      const drop = (table: string, ids: string[]) => setDb((d) => ({ ...d, [table]: (d as AnyDB)[table].filter((r) => !ids.includes(r.id)) }));
      return {
        db,
        ready,
        loading,
        error,
        saving: saving > 0,
        configured: !!backend,
        user: backend?.userEmail() ?? '',
        reload,
        save: async (table, row, fields, byField) => {
          if (!backend) return;
          const isNew = !(dbRef.current as AnyDB)[table].some((r) => r.id === row.id);
          const stamped = { ...row } as Record<string, unknown>;
          const f = fields ? [...(fields as string[])] : undefined;
          if (byField) stamped[byField as string] = backend.userEmail();
          else if ('updatedAt' in opts.schema[table]) {
            stamped.updatedAt = nowIso();
            stamped.updatedBy = backend.userEmail();
            f?.push('updatedAt', 'updatedBy');
          }
          put(table, [stamped as { id: string }]);
          const raw = opts.toRaw(table, stamped);
          await write([`${table}:${row.id}`], () => (isNew || !f ? backend.upsert(table, [raw]) : backend.patch(table, raw, f)));
        },
        saveMany: async (table, rows) => {
          if (!backend || !rows.length) return;
          const stamp = 'updatedAt' in opts.schema[table] ? { updatedAt: nowIso(), updatedBy: backend.userEmail() } : {};
          const list = rows.map((r) => ({ ...r, ...stamp }));
          put(table, list);
          await write(
            list.map((r) => `${table}:${r.id}`),
            () => backend.upsert(table, list.map((r) => opts.toRaw(table, r))),
          );
        },
        remove: async (table, id) => {
          if (!backend) return;
          drop(table, [id]);
          await write([`${table}:${id}`], () => backend.remove(table, [id]));
        },
        removeMany: async (table, ids) => {
          if (!backend || !ids.length) return;
          drop(table, ids);
          await write(
            ids.map((id) => `${table}:${id}`),
            () => backend.remove(table, ids),
          );
        },
      };
    }, [db, ready, loading, error, saving, backend, reload, write]);

    return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
  }

  return { Provider, useLive, tables };
}

/** Demo data kept in this browser only. */
export class LocalBackend implements LiveBackend {
  kind = 'demo' as const;
  private data: Record<string, RawRow[]>;
  constructor(
    private key: string,
    tables: string[],
    sample: () => Record<string, RawRow[]>,
  ) {
    let d: Record<string, RawRow[]> | null = null;
    try {
      d = JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      d = null;
    }
    this.data = d ?? sample();
    for (const t of tables) this.data[t] ??= [];
  }
  private persist() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.data));
    } catch {
      /* ignore */
    }
  }
  userEmail() {
    return 'Demo';
  }
  async init() {}
  async loadAll() {
    return JSON.parse(JSON.stringify(this.data)) as Record<string, RawRow[]>;
  }
  async upsert(table: string, rows: RawRow[]) {
    const list = this.data[table];
    for (const r of rows) {
      const i = list.findIndex((x) => x.id === r.id);
      if (i >= 0) list[i] = { ...list[i], ...r };
      else list.push({ ...r });
    }
    this.persist();
  }
  async patch(table: string, row: RawRow, fields: string[]) {
    const list = this.data[table];
    const cur = list.find((x) => x.id === row.id);
    if (!cur) return this.upsert(table, [row]);
    for (const f of fields) cur[f] = row[f] ?? '';
    this.persist();
  }
  async remove(table: string, ids: string[]) {
    this.data[table] = this.data[table].filter((x) => !ids.includes(x.id));
    this.persist();
  }
}
