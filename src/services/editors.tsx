// The pop-up editors used across Services: items, songs, times, and new plans/templates.
import { useId, useMemo, useState, type ReactNode } from 'react';
import { Confirm, Icon, Modal, SearchBox } from '../components/ui';
import { addDays, fmtDate, nowIso, todayStr, uid } from '../util';
import { useSched } from '../sched/store';
import { isSunday, sundayOnOrAfter, teamsOf } from '../sched/logic';
import { useSvc, useUi } from './store';
import { KINDS, NOTE_COLS, type Item, type Plan, type PlanTime, type Song } from './schema';
import { copyContents, datedPlans, fmtClock, fmtLength, joinLinks, lastUsed, linkLabel, nameOptions, parseLength, parseLinks, safeUrl, songDates, songOf, songSelectUrl, splitIds, templatesOf, typesOf, type SongLink } from './logic';

export const niceDate = (d: string) => fmtDate(d, { month: 'short', day: 'numeric', year: 'numeric' });

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {error ? <small className="error">{error}</small> : hint && <small className="muted">{hint}</small>}
    </label>
  );
}

export function SongLinks({ song }: { song: Song }) {
  const links = parseLinks(song.links).map((l) => ({ ...l, url: safeUrl(l.url) })).filter((l) => l.url);
  const select = songSelectUrl(song.ccli);
  if (select && !links.some((l) => l.url.includes('songselect.ccli.com'))) links.push({ label: 'SongSelect', url: select });
  if (!links.length) return null;
  return (
    <span className="song-links">
      {links.map((l, i) => (
        <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
          <Icon name="link" size={13} /> {linkLabel(l)}
        </a>
      ))}
    </span>
  );
}

// ---------------- songs ----------------

/** Search the library and pick a song, or add a new one by name. */
export function SongPicker({ onPick, onClose }: { onPick: (s: Song) => void; onClose: () => void }) {
  const { db, save } = useSvc();
  const [q, setQ] = useState('');
  const dates = useMemo(() => songDates(db), [db]);
  const typed = q.trim();
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const list = db.SvcSongs.filter((s) => s.active && words.every((w) => `${s.title} ${s.artist} ${s.themes}`.toLowerCase().includes(w))).sort((a, b) => a.title.localeCompare(b.title));
  const addNew = () => {
    const s = blankSong(typed);
    save('SvcSongs', s);
    onPick(s);
  };
  return (
    <Modal title="Pick a song" onClose={onClose}>
      <SearchBox value={q} onChange={setQ} placeholder="Search songs, artists or themes" />
      <ul className="pick-list">
        {list.slice(0, 100).map((s) => {
          const last = lastUsed(s, dates);
          return (
            <li key={s.id}>
              <button className="pick-row" onClick={() => onPick(s)}>
                <span className="pick-name">{s.title}</span>
                <span className="pick-meta">
                  <span className="muted">
                    {[s.artist, s.keys && `Keys: ${s.keys}`, last ? `${last > todayStr() ? 'Planned' : 'Last used'} ${niceDate(last)}` : 'Not used yet'].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!list.length && !typed && <p className="muted small">No songs yet. Type a title to add the first one.</p>}
      {typed && !list.some((s) => s.title.toLowerCase() === typed.toLowerCase()) && (
        <button className="btn sm" style={{ marginTop: 10 }} onClick={addNew}>
          <Icon name="plus" size={16} /> Add “{typed}” as a new song
        </button>
      )}
    </Modal>
  );
}

export const blankSong = (title = ''): Song => ({
  id: uid('so'), title, artist: '', ccli: '', keys: '', bpm: '', length: 0, themes: '', links: '', notes: '', lastUsed: '', active: true, createdAt: nowIso(), updatedBy: '', updatedAt: '',
});

export function SongEditor({ song, isNew, onClose }: { song: Song; isNew?: boolean; onClose: () => void }) {
  const { db, save } = useSvc();
  const { toast } = useUi();
  const [s, setS] = useState(song);
  const [len, setLen] = useState(fmtLength(song.length));
  const [links, setLinks] = useState<SongLink[]>(() => {
    const l = parseLinks(song.links);
    return l.length ? l : [{ label: 'Chart', url: '' }, { label: 'Recording', url: '' }];
  });
  const [tried, setTried] = useState(false);
  const length = parseLength(len);
  const badLink = links.some((l) => l.url.trim() && !safeUrl(l.url));
  const used = useMemo(() => songDates(db).get(song.id) ?? [], [db, song.id]);
  const set = (p: Partial<Song>) => setS({ ...s, ...p });
  const setLink = (i: number, p: Partial<SongLink>) => setLinks(links.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const submit = () => {
    setTried(true);
    if (!s.title.trim() || length === null || badLink) return;
    const next: Song = { ...s, title: s.title.trim(), length, links: joinLinks(links.map((l) => ({ ...l, url: safeUrl(l.url) }))) };
    const changed = (Object.keys(next) as (keyof Song)[]).filter((k) => next[k] !== song[k]);
    if (isNew) save('SvcSongs', next);
    else if (changed.length) save('SvcSongs', next, changed);
    onClose();
  };
  return (
    <Modal
      title={isNew ? 'New song' : song.title}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button
              className="btn ghost"
              onClick={() => {
                save('SvcSongs', { ...song, active: !song.active }, ['active']);
                toast(song.active ? `“${song.title}” is archived` : `“${song.title}” is back in the library`);
                onClose();
              }}
            >
              {song.active ? 'Archive' : 'Restore'}
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={submit}>
            Save
          </button>
        </>
      }
    >
      <Field label="Title" error={tried && !s.title.trim() ? 'Enter a title.' : ''}>
        <input value={s.title} autoFocus={isNew} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field label="Artist">
        <input value={s.artist} onChange={(e) => set({ artist: e.target.value })} />
      </Field>
      <div className="svc-fields">
        <Field label="Keys" hint="e.g. A, B, E">
          <input value={s.keys} onChange={(e) => set({ keys: e.target.value })} />
        </Field>
        <Field label="BPM">
          <input value={s.bpm} inputMode="decimal" onChange={(e) => set({ bpm: e.target.value })} />
        </Field>
        <Field label="Length" error={length === null ? 'Use minutes:seconds, like 4:30.' : ''}>
          <input value={len} placeholder="4:30" onChange={(e) => setLen(e.target.value)} />
        </Field>
        <Field label="CCLI #">
          <input value={s.ccli} inputMode="numeric" onChange={(e) => set({ ccli: e.target.value })} />
        </Field>
      </div>
      {(songSelectUrl(s.ccli) || s.title.trim()) && (
        <a
          className="btn sm songselect"
          href={songSelectUrl(s.ccli) || 'https://songselect.ccli.com/search/results?search=' + encodeURIComponent(s.title.trim())}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon name="link" size={15} /> {songSelectUrl(s.ccli) ? 'Open in SongSelect' : 'Find on SongSelect'}
        </a>
      )}
      <div className="field">
        <span>Charts and recordings</span>
        {links.map((l, i) => (
          <div key={i} className="link-row">
            <input aria-label="Link name" value={l.label} placeholder="Name" onChange={(e) => setLink(i, { label: e.target.value })} />
            <input aria-label="Link address" value={l.url} type="url" placeholder="Paste a Drive, YouTube or Spotify link" onChange={(e) => setLink(i, { url: e.target.value })} />
            <button className="icon-btn sm" aria-label="Remove link" onClick={() => setLinks(links.filter((_, j) => j !== i))}>
              <Icon name="x" size={16} />
            </button>
          </div>
        ))}
        {badLink && <small className="error">One of these isn't a web link. Paste the whole address.</small>}
        <button className="btn sm ghost" onClick={() => setLinks([...links, { label: '', url: '' }])}>
          <Icon name="plus" size={16} /> Add a link
        </button>
      </div>
      <Field label="Themes">
        <input value={s.themes} placeholder="e.g. Advent, Communion" onChange={(e) => set({ themes: e.target.value })} />
      </Field>
      <Field label="Notes">
        <textarea rows={2} value={s.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Field>
      {!isNew && (used.length > 0 || song.lastUsed) && (
        <p className="muted small">On plans: {used.length ? [...used].reverse().slice(0, 12).map(niceDate).join(' · ') : `last used ${niceDate(song.lastUsed)}`}</p>
      )}
    </Modal>
  );
}

// ---------------- items ----------------

export function ItemEditor({ item, isNew, plan, onClose }: { item: Item; isNew?: boolean; plan: Plan; onClose: () => void }) {
  const { db, save, remove } = useSvc();
  const { db: sched } = useSched();
  const { toast } = useUi();
  const [it, setIt] = useState(item);
  const [len, setLen] = useState(fmtLength(item.length));
  const [picking, setPicking] = useState(false);
  const [editSong, setEditSong] = useState(false);
  const names = useMemo(() => nameOptions(sched, plan.date), [sched, plan.date]);
  const listId = useId();
  const song = songOf(db, it);
  const length = parseLength(len);
  const kind = KINDS.find((k) => k.id === it.kind)!;
  const set = (p: Partial<Item>) => setIt((x) => ({ ...x, ...p }));
  const pick = (s: Song) => {
    const keys = s.keys.split(',').map((k) => k.trim()).filter(Boolean);
    set({ songId: s.id, title: '', key: keys.length === 1 ? keys[0] : '' });
    if (!len.trim() || (song && length === song.length)) setLen(fmtLength(s.length));
    setPicking(false);
  };
  const ok = length !== null && (it.songId || it.title.trim());
  const submit = () => {
    if (!ok) return;
    const badLink = it.link.trim() && !safeUrl(it.link);
    if (badLink) return toast("That link isn't a web address.", 'error');
    const next: Item = { ...it, title: it.title.trim(), person: it.person.trim(), link: safeUrl(it.link), length: it.kind === 'header' ? 0 : length! };
    const changed = (Object.keys(next) as (keyof Item)[]).filter((k) => next[k] !== item[k]);
    if (isNew) save('SvcItems', next);
    else if (changed.length) save('SvcItems', next, changed);
    onClose();
  };
  if (picking) return <SongPicker onPick={pick} onClose={() => setPicking(false)} />;
  if (editSong && song) return <SongEditor song={song} onClose={() => setEditSong(false)} />;
  const keys = song ? song.keys.split(',').map((k) => k.trim()).filter(Boolean) : [];
  return (
    <Modal
      title={isNew ? `New ${kind.label.toLowerCase()}` : `Edit ${kind.label.toLowerCase()}`}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button
              className="btn ghost danger-text"
              onClick={() => {
                remove('SvcItems', item.id);
                onClose();
              }}
            >
              Delete
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={submit} disabled={!ok}>
            Save
          </button>
        </>
      }
    >
      {it.kind === 'song' && (
        <div className="field">
          <span>Song</span>
          {song ? (
            <div className="song-box">
              <div>
                <b>{song.title}</b>
                <div className="muted small">{[song.artist, song.bpm && `${song.bpm} BPM`].filter(Boolean).join(' · ')}</div>
                <SongLinks song={song} />
              </div>
              <span className="spacer" />
              <button className="btn sm ghost" onClick={() => setEditSong(true)}>
                Edit song
              </button>
              <button className="btn sm" onClick={() => setPicking(true)}>
                Change
              </button>
            </div>
          ) : (
            <button className="btn" onClick={() => setPicking(true)}>
              <Icon name="search" size={16} /> Pick from your songs
            </button>
          )}
        </div>
      )}
      {!song && (
        <Field label={it.kind === 'song' ? 'Or a placeholder' : 'Title'} hint={it.kind === 'song' ? 'Shows until you pick the song.' : undefined}>
          <input value={it.title} autoFocus={isNew && it.kind !== 'song'} placeholder={it.kind === 'song' ? 'e.g. Song 1' : ''} onChange={(e) => set({ title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && submit()} />
        </Field>
      )}
      {it.kind !== 'header' && (
        <>
          <div className="svc-fields">
            {song && (
              <Field label="Key">
                <input value={it.key} list={listId + 'k'} placeholder={keys.join(', ')} onChange={(e) => set({ key: e.target.value })} />
                <datalist id={listId + 'k'}>
                  {keys.map((k) => (
                    <option key={k} value={k} />
                  ))}
                </datalist>
              </Field>
            )}
            <Field label="Person">
              <input value={it.person} list={listId} onChange={(e) => set({ person: e.target.value })} />
              <datalist id={listId}>
                {names.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </Field>
            <Field label="Length (optional)" error={length === null ? 'Use minutes:seconds, like 4:30.' : ''}>
              <input value={len} placeholder="e.g. 4:30" onChange={(e) => setLen(e.target.value)} />
            </Field>
          </div>
          {it.kind === 'media' && (
            <Field label="Link">
              <input value={it.link} type="url" placeholder="Paste a link to the video or file" onChange={(e) => set({ link: e.target.value })} />
            </Field>
          )}
          <Field label="Details">
            <textarea rows={3} value={it.notes} placeholder="Shown under the title for everyone" onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          {NOTE_COLS.map((c) => (
            <Field key={c.id} label={`${c.label} notes`}>
              <textarea rows={1} value={it[c.id]} onChange={(e) => set({ [c.id]: e.target.value })} />
            </Field>
          ))}
        </>
      )}
    </Modal>
  );
}

// ---------------- times ----------------

export function TimeEditor({ time, isNew, plan, onClose }: { time: PlanTime; isNew?: boolean; plan: Plan; onClose: () => void }) {
  const { save, remove } = useSvc();
  const { db: sched } = useSched();
  const [t, setT] = useState(time);
  const teams = teamsOf(sched).filter((x) => x.kind === 'service');
  const on = splitIds(t.teams);
  const ok = t.label.trim() && t.time && !Number.isNaN(t.offset);
  const submit = () => {
    const next = { ...t, label: t.label.trim() };
    const changed = (Object.keys(next) as (keyof PlanTime)[]).filter((k) => next[k] !== time[k]);
    if (isNew) save('SvcTimes', next);
    else if (changed.length) save('SvcTimes', next, changed);
    onClose();
  };
  const setDate = (d: string) => {
    if (!d) return;
    setT({ ...t, offset: Math.round((Date.parse(d) - Date.parse(plan.date)) / 86400000) });
  };
  return (
    <Modal
      title={isNew ? 'Add a time' : 'Edit time'}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button
              className="btn ghost danger-text"
              onClick={() => {
                remove('SvcTimes', time.id);
                onClose();
              }}
            >
              Delete
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ok} onClick={submit}>
            Save
          </button>
        </>
      }
    >
      <Field label="What">
        <input value={t.label} placeholder="e.g. Rehearsal, Sound check" autoFocus={isNew} onChange={(e) => setT({ ...t, label: e.target.value })} />
      </Field>
      <div className="svc-fields">
        {plan.date ? (
          <Field label="Day">
            <input type="date" value={addDays(plan.date, t.offset)} onChange={(e) => setDate(e.target.value)} />
          </Field>
        ) : (
          <Field label="Day">
            <select value={t.offset} onChange={(e) => setT({ ...t, offset: Number(e.target.value) })}>
              {[0, -1, -2, -3, -4, -5, -6, -7].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'Day of the service' : `${-n} day${n === -1 ? '' : 's'} before`}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Time">
          <input type="time" value={t.time} onChange={(e) => setT({ ...t, time: e.target.value })} />
        </Field>
      </div>
      <div className="field">
        <span>Who's needed</span>
        <div className="pill-row">
          <button className={`pill ${on.length ? '' : 'on'}`} aria-pressed={!on.length} onClick={() => setT({ ...t, teams: '' })}>
            Everyone
          </button>
          {teams.map((x) => (
            <button
              key={x.id}
              className={`pill ${on.includes(x.id) ? 'on' : ''}`}
              aria-pressed={on.includes(x.id)}
              onClick={() => setT({ ...t, teams: (on.includes(x.id) ? on.filter((i) => i !== x.id) : [...on, x.id]).join('; ') })}
            >
              {x.name}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

// ---------------- plans ----------------

/** Creates a plan (optionally from a template) and makes sure the Scheduler has the date. */
export function useCreatePlan() {
  const { db, save, saveMany } = useSvc();
  const { db: sched, save: saveSched } = useSched();
  return async (p: { date: string; typeId: string; time: string; title: string; from: string }) => {
    const plan: Plan = { id: uid('pl'), kind: 'plan', typeId: p.typeId, date: p.date, time: p.time, title: '', series: '', notes: '', createdAt: nowIso(), updatedBy: '', updatedAt: '' };
    const type = db.SvcTypes.find((t) => t.id === p.typeId);
    const info = sched.SchedDates.find((d) => d.date === p.date);
    const special = !isSunday(p.date);
    const title = p.title || info?.title || (special ? type?.name ?? '' : '');
    if (!info && (title || special)) await saveSched('SchedDates', { id: 'sd_' + p.date, date: p.date, title, notes: '', extra: special, updatedBy: '', updatedAt: '' });
    else if (info && title !== info.title) await saveSched('SchedDates', { ...info, title }, ['title']);
    await save('SvcPlans', plan);
    if (p.from) {
      const c = copyContents(db, p.from, plan.id);
      await saveMany('SvcItems', c.items);
      await saveMany('SvcTimes', c.times);
    }
    return plan.id;
  };
}

/** The template normally used for a service type. */
export function usualTemplate(db: ReturnType<typeof useSvc>['db'], typeId: string) {
  return templatesOf(db).find((t) => t.typeId === typeId)?.id ?? '';
}

export function NewPlan({ date: asked, onClose }: { date?: string; onClose: () => void }) {
  const { db } = useSvc();
  const { db: sched } = useSched();
  const { navigate, toast } = useUi();
  const create = useCreatePlan();
  const types = typesOf(db);
  const have = new Set(datedPlans(db).map((p) => p.date));
  const firstFree = () => {
    let d = sundayOnOrAfter(todayStr());
    while (have.has(d)) d = addDays(d, 7);
    return d;
  };
  const [date, setDate] = useState(asked ?? firstFree);
  const [typeId, setTypeId] = useState(types[0]?.id ?? '');
  const [title, setTitle] = useState<string | null>(null);
  const [from, setFrom] = useState(() => usualTemplate(db, types[0]?.id ?? ''));
  const [typedTime, setTime] = useState<string | null>(null);
  // the service's usual time, or else the time on the template or plan it's copied from
  const time = typedTime ?? (types.find((t) => t.id === typeId)?.time || db.SvcPlans.find((p) => p.id === from)?.time || '');
  const [busy, setBusy] = useState(false);
  const known = sched.SchedDates.find((d) => d.date === date)?.title ?? '';
  const clash = datedPlans(db).filter((p) => p.date === date);
  const past = datedPlans(db).reverse().slice(0, 30);
  const go = async () => {
    setBusy(true);
    try {
      const id = await create({ date, typeId, time, title: (title ?? known).trim(), from });
      onClose();
      navigate('/services/plan?id=' + id);
    } catch {
      toast("The plan wasn't saved completely. Check your connection and try again.", 'error');
      setBusy(false);
    }
  };
  return (
    <Modal
      title="New plan"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!date || !typeId || busy} onClick={go}>
            {busy ? 'Creating…' : 'Create plan'}
          </button>
        </>
      }
    >
      <Field label="Service">
        <select
          value={typeId}
          onChange={(e) => {
            setTypeId(e.target.value);
            setTime(null);
            setFrom(usualTemplate(db, e.target.value));
          }}
        >
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="svc-fields">
        <Field label="Date" error={clash.length ? 'There is already a plan for this date.' : ''}>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Start time">
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
      </div>
      <Field label="Title (optional)" hint="The same topic the Scheduler shows for this date.">
        <input value={title ?? known} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Start from">
        <select value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">A blank plan</option>
          <optgroup label="Templates">
            {templatesOf(db).map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </optgroup>
          <optgroup label="Copy another plan">
            {past.map((p) => (
              <option key={p.id} value={p.id}>
                {niceDate(p.date)}
              </option>
            ))}
          </optgroup>
        </select>
      </Field>
    </Modal>
  );
}

/** Date, service, start time, series and notes. */
export function PlanDetails({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const { db, save } = useSvc();
  const { db: sched, save: saveSched } = useSched();
  const tpl = plan.kind === 'template';
  const info = sched.SchedDates.find((d) => d.date === plan.date);
  const [p, setP] = useState(plan);
  const [title, setTitle] = useState(tpl ? plan.title : info?.title ?? plan.title);
  const types = db.SvcTypes.filter((t) => t.active || t.id === plan.typeId);
  const moved = !tpl && p.date !== plan.date;
  const submit = () => {
    const next = { ...p, title: tpl ? title.trim() : plan.title };
    const changed = (Object.keys(next) as (keyof Plan)[]).filter((k) => next[k] !== plan[k]);
    if (changed.length) save('SvcPlans', next, changed);
    if (!tpl && p.date) {
      const at = sched.SchedDates.find((d) => d.date === p.date);
      const t = title.trim();
      // moving to another date keeps the topic already there, unless this one was typed in
      if (!at && (t || !isSunday(p.date))) saveSched('SchedDates', { id: 'sd_' + p.date, date: p.date, title: t, notes: '', extra: !isSunday(p.date), updatedBy: '', updatedAt: '' });
      else if (at && at.title !== t && (!moved || t !== (info?.title ?? ''))) saveSched('SchedDates', { ...at, title: t }, ['title']);
    }
    onClose();
  };
  return (
    <Modal
      title={tpl ? 'Template details' : 'Plan details'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={tpl ? !title.trim() : !p.date} onClick={submit}>
            Save
          </button>
        </>
      }
    >
      <Field label={tpl ? 'Template name' : 'Title'} hint={tpl ? undefined : 'Also shows in the Scheduler and the staff agenda.'}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      {!tpl && (
        <Field label="Series">
          <input value={p.series} onChange={(e) => setP({ ...p, series: e.target.value })} />
        </Field>
      )}
      <Field label="Service">
        <select value={p.typeId} onChange={(e) => setP({ ...p, typeId: e.target.value })}>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="svc-fields">
        {!tpl && (
          <Field label="Date" hint={moved ? 'The people scheduled stay on their original date in the Scheduler.' : undefined}>
            <input type="date" value={p.date} onChange={(e) => setP({ ...p, date: e.target.value })} />
          </Field>
        )}
        <Field label="Start time">
          <input type="time" value={p.time} onChange={(e) => setP({ ...p, time: e.target.value })} />
        </Field>
      </div>
      <Field label="Notes">
        <textarea rows={3} value={p.notes} placeholder="Shown at the top of the plan for everyone" onChange={(e) => setP({ ...p, notes: e.target.value })} />
      </Field>
    </Modal>
  );
}

/** Adds the order and times from a template or another plan. */
export function CopyInto({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const { db, saveMany } = useSvc();
  const { toast } = useUi();
  const [q, setQ] = useState('');
  const plans = datedPlans(db)
    .filter((p) => p.id !== plan.id && (!q || `${niceDate(p.date)} ${p.series}`.toLowerCase().includes(q.toLowerCase())))
    .reverse()
    .slice(0, 40);
  const go = async (id: string, name: string) => {
    const c = copyContents(db, id, plan.id);
    onClose();
    await saveMany('SvcItems', c.items);
    await saveMany('SvcTimes', c.times);
    toast(`Added ${c.items.length} items from ${name}`);
  };
  return (
    <Modal title="Add items from…" onClose={onClose}>
      <p className="muted small">Everything in it is added after what's already on this plan.</p>
      <h4 className="sub">Templates</h4>
      <ul className="pick-list">
        {templatesOf(db)
          .filter((t) => t.id !== plan.id)
          .map((t) => (
            <li key={t.id}>
              <button className="pick-row" onClick={() => go(t.id, t.title)}>
                <span className="pick-name">{t.title}</span>
              </button>
            </li>
          ))}
      </ul>
      <h4 className="sub">Other plans</h4>
      <SearchBox value={q} onChange={setQ} placeholder="Search by date or series" />
      <ul className="pick-list">
        {plans.map((p) => (
          <li key={p.id}>
            <button className="pick-row" onClick={() => go(p.id, niceDate(p.date))}>
              <span className="pick-name">{niceDate(p.date)}</span>
              {p.series && <span className="pick-meta muted">{p.series}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function DeletePlan({ plan, name, onClose, onDone }: { plan: Plan; name: string; onClose: () => void; onDone: () => void }) {
  const { db, remove, removeMany } = useSvc();
  const items = db.SvcItems.filter((i) => i.planId === plan.id).map((i) => i.id);
  const times = db.SvcTimes.filter((t) => t.planId === plan.id).map((t) => t.id);
  return (
    <Confirm
      title={`Delete ${name}?`}
      message={`This deletes its ${items.length} items and can't be undone. ${plan.kind === 'plan' ? 'People scheduled for that day stay in the Scheduler.' : 'Plans already made from it stay as they are.'}`}
      onConfirm={() => {
        remove('SvcPlans', plan.id);
        removeMany('SvcItems', items);
        removeMany('SvcTimes', times);
        onDone();
      }}
      onClose={onClose}
    />
  );
}

export const clock = fmtClock;
