// Staff data for the demo: kept in this browser only.
import type { RawRow } from '../data/schema';
import { STAFF, STAFF_TABLES } from './schema';
import { addDays, todayStr } from '../util';

const LS = 'ca.demoStaff';

export class MemoryBackend {
  kind = 'demo' as const;
  private data: Record<string, RawRow[]>;
  constructor() {
    let d: Record<string, RawRow[]> | null = null;
    try {
      d = JSON.parse(localStorage.getItem(LS) || 'null');
    } catch {
      d = null;
    }
    this.data = d ?? sample();
    for (const t of STAFF_TABLES) this.data[t] ??= [];
  }
  private persist() {
    try {
      localStorage.setItem(LS, JSON.stringify(this.data));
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

function sample(): Record<string, RawRow[]> {
  const t = todayStr();
  const ts = new Date().toISOString();
  const task = (id: string, title: string, assignees: string, status: string, priority = false) => ({ id, title, notes: '', assignees, priority: priority ? 'TRUE' : 'FALSE', status, due: '', createdBy: 'Demo', createdAt: ts, updatedBy: '', updatedAt: '', doneAt: '' });
  return {
    Meetings: [],
    Prayer: [
      { id: 'pr_1', request: 'Healing for Judy', notes: '', addedOn: t, addedBy: 'Demo', answeredOn: '', answerNote: '' },
      { id: 'pr_2', request: 'For people to come Saturday', notes: '', addedOn: t, addedBy: 'Demo', answeredOn: '', answerNote: '' },
    ],
    Tasks: [
      task('t_1', 'Bylaws revisions', STAFF[0], 'in_progress', true),
      task('t_2', 'Informational brochure', STAFF[1], 'in_progress'),
      task('t_3', 'Youth room prayer wall', STAFF[2], 'not_started'),
      task('t_4', 'New welcome video', `${STAFF[1]}; Media Team`, 'not_started', true),
      task('t_5', 'Find someone to prepare communion', 'Hospitality', 'not_started'),
    ],
    Assignees: [
      { id: 'as_1', name: 'Media Team', kind: 'ministry', active: 'TRUE' },
      { id: 'as_2', name: 'Hospitality', kind: 'ministry', active: 'TRUE' },
      { id: 'as_3', name: 'Tonya', kind: 'person', active: 'TRUE' },
    ],
    Schedule: [],
    Dates: [{ id: 'd_1', date: addDays(t, 10), title: 'Christmas Fest', notes: '' }],
  };
}
