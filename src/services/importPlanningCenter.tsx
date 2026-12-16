// Brings in the file made by scripts/planning-center-export.mjs. Ids come from Planning Center's, so
// running it again adds only what's missing and never changes what's already here.
import { useMemo, useState } from 'react';
import { Modal } from '../components/ui';
import { nowIso, todayStr } from '../util';
import { useSched } from '../sched/store';
import { isSunday } from '../sched/logic';
import type { ServiceDate } from '../sched/schema';
import { useSvc, useUi } from './store';
import type { Item, Plan, ServiceType, Song, SvcDB } from './schema';

interface PcItem { id: string; title: string | null; sequence: number; item_type: string; length: number | null; description: string | null; key_name: string | null; songId: string | null; notes: { category_name: string; content: string | null }[] }
interface PcPlan { id: string; title: string | null; series_title: string | null; sort_date: string; items: PcItem[] }
interface PcArrangement { name: string | null; bpm: number | null; length: number | null; keys: { name: string | null; starting_key: string | null }[] }
interface PcSong { id: string; title: string; author: string | null; ccli_number: number | null; themes: string | null; notes: string | null; hidden: boolean | null; last_scheduled_at: string | null; created_at: string | null; arrangements: PcArrangement[] }
export interface PcExport { songs: PcSong[]; serviceTypes: { id: string; name: string; templates: { id: string; name: string; items: PcItem[] }[]; plans: PcPlan[] }[] }

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const multi = (s: string | null | undefined) => (s ?? '').replace(/\r\n?/g, '\n').trim();
const PLACEHOLDER = /^(song \d+|(response|opening|closing) song)$/i;

function toSong(s: PcSong): Song {
  const uniq = (l: (string | null)[]) => [...new Set(l.filter((x): x is string => !!x))];
  const keys = s.arrangements.flatMap((a) => a.keys);
  const named = keys.filter((k) => k.name && k.starting_key).map((k) => `${k.name}: ${k.starting_key}`);
  const artist = clean(s.arrangements.find((a) => a.name)?.name);
  return {
    id: 'pc_so_' + s.id,
    title: clean(s.title),
    artist: artist && artist !== 'Default Arrangement' ? artist : clean(s.author),
    ccli: s.ccli_number ? String(s.ccli_number) : '',
    keys: uniq(keys.map((k) => k.starting_key)).join(', '),
    bpm: String(s.arrangements.find((a) => a.bpm)?.bpm ?? ''),
    length: s.arrangements.find((a) => a.length)?.length ?? 0,
    themes: clean(s.themes),
    links: '',
    notes: [multi(s.notes), ...new Set(named)].filter(Boolean).join('\n'),
    lastUsed: (s.last_scheduled_at ?? '').slice(0, 10),
    active: !s.hidden,
    createdAt: s.created_at ?? '',
    updatedBy: '',
    updatedAt: '',
  };
}

/** Works out what to add; changes nothing. */
export function planImport(x: PcExport, db: SvcDB, dates: ServiceDate[], today: string) {
  const has = (rows: { id: string }[]) => new Set(rows.map((r) => r.id));
  const songIds = has(db.SvcSongs);
  const planIds = has(db.SvcPlans);
  const byTitle = new Map(db.SvcSongs.map((s) => [s.title.toLowerCase(), s.id]));
  const songRef = new Map<string, string>();
  const songs: Song[] = [];
  for (const raw of x.songs) {
    const s = toSong(raw);
    const same = songIds.has(s.id) ? s.id : byTitle.get(s.title.toLowerCase());
    songRef.set(raw.id, same ?? s.id);
    if (!same) songs.push(s);
  }

  const toItem = (planId: string, i: PcItem): Item => {
    const title = clean(i.title);
    const songId = (i.item_type === 'song' && i.songId && songRef.get(i.songId)) || '';
    const kind = i.item_type === 'header' ? 'header' : i.item_type === 'media' ? 'media' : songId || i.item_type === 'song' || PLACEHOLDER.test(title) ? 'song' : 'item';
    const person = i.notes.filter((n) => n.category_name === 'Person').map((n) => clean(n.content)).filter(Boolean).join(', ');
    const other = i.notes.filter((n) => n.category_name !== 'Person' && clean(n.content)).map((n) => `${n.category_name}: ${multi(n.content)}`);
    return {
      id: 'pc_it_' + i.id, planId, kind, title: songId ? '' : title, length: kind === 'header' ? 0 : i.length ?? 0, person, notes: [multi(i.description), ...other].filter(Boolean).join('\n'),
      av: '', band: '', vocals: '', songId, key: i.key_name ?? '', link: '', sort: i.sequence ?? 0, updatedBy: '', updatedAt: '',
    };
  };

  const types: ServiceType[] = [];
  const plans: Plan[] = [];
  const items: Item[] = [];
  const newDates: ServiceDate[] = [];
  const skipped: string[] = [];
  const blank = { series: '', notes: '', createdAt: nowIso(), updatedBy: '', updatedAt: '' };
  const typeId = (name: string) => db.SvcTypes.find((t) => t.name.toLowerCase() === name.toLowerCase())?.id ?? '';

  for (const t of x.serviceTypes) {
    const withItems = t.plans.filter((p) => p.items.length);
    if (!withItems.length && !t.templates.some((m) => m.items.length)) continue;
    let type = typeId(clean(t.name));
    if (!type) {
      type = 'pc_ty_' + t.id;
      types.push({ id: type, name: clean(t.name), time: '', sort: 10 + types.length, active: true });
    }
    for (const m of t.templates) {
      const id = 'pc_tp_' + m.id;
      if (!m.items.length || planIds.has(id)) continue;
      const name = clean(m.name);
      // a template for something else, kept under Sunday Service, shouldn't become the Sunday default
      const own = /sunday/i.test(name) || !/sunday/i.test(t.name) ? type : typeId(name) || typeId('Special Service') || type;
      plans.push({ ...blank, id, kind: 'template', typeId: own, date: '', time: /sunday/i.test(name) ? '10:30' : /christmas eve/i.test(name) ? '18:00' : '', title: name });
      items.push(...m.items.map((i) => toItem(id, i)));
    }
    const songCount = (p: PcPlan) => p.items.filter((i) => i.item_type === 'song').length;
    const seen = new Set<string>();
    for (const p of [...withItems].sort((a, b) => a.sort_date.localeCompare(b.sort_date) || songCount(b) - songCount(a))) {
      const id = 'pc_pl_' + p.id;
      const date = p.sort_date.slice(0, 10);
      if (planIds.has(id)) {
        seen.add(date);
        continue;
      }
      // the same service twice on one day: keep the one that was filled in, or the one made here
      if (seen.has(date) || db.SvcPlans.some((e) => e.kind === 'plan' && e.date === date && e.typeId === type)) {
        skipped.push(date);
        continue;
      }
      seen.add(date);
      const title = clean(p.title);
      plans.push({ ...blank, id, kind: 'plan', typeId: type, date, time: p.sort_date.slice(11, 16), title, series: clean(p.series_title) });
      items.push(...p.items.map((i) => toItem(id, i)));
      // upcoming special services also need to be in the Scheduler
      if (date >= today && !isSunday(date) && !dates.some((d) => d.date === date)) newDates.push({ id: 'sd_' + date, date, title: title || clean(t.name), notes: '', extra: true, updatedBy: '', updatedAt: '' });
    }
  }
  return { songs, types, plans, items, newDates, skipped };
}

export function ImportPlanningCenter({ file, onClose }: { file: PcExport; onClose: () => void }) {
  const { db, saveMany } = useSvc();
  const { db: sched, saveMany: saveSched } = useSched();
  const { toast } = useUi();
  const [todo] = useState(() => planImport(file, db, sched.SchedDates, todayStr()));
  const [step, setStep] = useState('');
  const c = useMemo(() => {
    const today = todayStr();
    return {
      templates: todo.plans.filter((p) => p.kind === 'template').length,
      upcoming: todo.plans.filter((p) => p.kind === 'plan' && p.date >= today).length,
      past: todo.plans.filter((p) => p.kind === 'plan' && p.date < today).length,
    };
  }, [todo]);
  const nothing = !todo.plans.length && !todo.songs.length;
  const go = async () => {
    try {
      setStep('Adding songs…');
      await saveMany('SvcTypes', todo.types);
      await saveMany('SvcSongs', todo.songs);
      setStep('Adding plans…');
      for (let i = 0; i < todo.items.length; i += 500) await saveMany('SvcItems', todo.items.slice(i, i + 500));
      await saveSched('SchedDates', todo.newDates);
      await saveMany('SvcPlans', todo.plans); // last: a plan that's here is known to be complete
      toast('Everything from Planning Center is in');
      onClose();
    } catch {
      toast("It didn't finish. Run it again and it will pick up what's missing.", 'error');
      setStep('');
    }
  };
  return (
    <Modal
      title="Import from Planning Center"
      onClose={step ? () => {} : onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={!!step}>
            {nothing ? 'Close' : 'Cancel'}
          </button>
          {!nothing && (
            <button className="btn primary" onClick={go} disabled={!!step}>
              {step || 'Import'}
            </button>
          )}
        </>
      }
    >
      {nothing ? (
        <p>Everything in this file is already here.</p>
      ) : (
        <>
          <p>This adds:</p>
          <ul>
            <li>{todo.songs.length} songs</li>
            <li>{c.templates} templates</li>
            <li>{c.upcoming} upcoming plans</li>
            <li>{c.past} past plans</li>
          </ul>
          {todo.skipped.length > 0 && <p className="muted small">Skipping a second plan for the same day: {todo.skipped.join(', ')}.</p>}
          <p className="muted small">Nothing already in FC Hub is changed. Keep this page open until it finishes.</p>
        </>
      )}
    </Modal>
  );
}
