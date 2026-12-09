// Staff data for the demo: kept in this browser only.
import type { RawRow } from '../data/schema';
import { LocalBackend } from '../data/liveStore';
import { STAFF, STAFF_TABLES } from './schema';
import { addDays, todayStr } from '../util';

const LS = 'ca.demoStaff';

export class MemoryBackend extends LocalBackend {
  constructor() {
    super(LS, STAFF_TABLES, sample);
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
