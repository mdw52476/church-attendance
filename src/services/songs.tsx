// The song library.
import { useMemo, useState } from 'react';
import { Empty, Icon, SearchBox } from '../components/ui';
import { todayStr } from '../util';
import { useSvc, useUi } from './store';
import { SongEditor, SongLinks, blankSong, niceDate } from './editors';
import { lastUsed, songDates } from './logic';
import type { Song } from './schema';

type Sort = 'title' | 'recent' | 'oldest' | 'most';

export function Songs() {
  const { db } = useSvc();
  const { canEdit } = useUi();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('title');
  const [archived, setArchived] = useState(false);
  const [edit, setEdit] = useState<{ song: Song; isNew: boolean } | null>(null);
  const dates = useMemo(() => songDates(db), [db]);
  const today = todayStr();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = db.SvcSongs.filter((s) => s.active !== archived && words.every((w) => `${s.title} ${s.artist} ${s.themes} ${s.ccli}`.toLowerCase().includes(w)))
    .map((song) => ({ song, last: lastUsed(song, dates), n: dates.get(song.id)?.length ?? 0 }))
    .sort((a, b) => {
      const t = a.song.title.localeCompare(b.song.title, undefined, { numeric: true });
      if (sort === 'recent') return b.last.localeCompare(a.last) || t;
      if (sort === 'oldest') return a.last.localeCompare(b.last) || t;
      if (sort === 'most') return b.n - a.n || t;
      return t;
    });
  const hasArchived = db.SvcSongs.some((s) => !s.active);
  return (
    <div className="page svc-page">
      <div className="page-head">
        <h1>Songs</h1>
        <span className="muted">{list.length}</span>
        <span className="spacer" />
        {canEdit && (
          <button className="btn primary" onClick={() => setEdit({ song: blankSong(), isNew: true })}>
            <Icon name="plus" size={18} /> Add a song
          </button>
        )}
      </div>
      <div className="song-tools">
        <SearchBox value={q} onChange={setQ} placeholder="Search title, artist or theme" />
        <select aria-label="Sort songs" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="title">A to Z</option>
          <option value="recent">Used most recently</option>
          <option value="oldest">Not used in longest</option>
          <option value="most">Used most often</option>
        </select>
        {(hasArchived || archived) && canEdit && (
          <label className="check small">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            Archived
          </label>
        )}
      </div>
      <div className="card song-card">
        <div className="song-row song-head" aria-hidden="true">
          <span>Title</span>
          <span>Keys</span>
          <span>BPM</span>
          <span>Last scheduled</span>
          <span>Links</span>
        </div>
        {list.map(({ song: s, last, n }) => (
          <div key={s.id} className="song-row">
            <span className="song-name">
              {canEdit ? <button onClick={() => setEdit({ song: s, isNew: false })}>{s.title}</button> : <b>{s.title}</b>}
              <small className="muted">{s.artist}</small>
            </span>
            <span data-label="Keys">{s.keys}</span>
            <span data-label="BPM">{s.bpm}</span>
            <span data-label={last > today ? 'Planned' : 'Last'}>
              {last ? niceDate(last) : <span className="muted">Not yet</span>}
              {n > 1 && <small className="muted"> · {n} times</small>}
            </span>
            <span>
              <SongLinks song={s} />
            </span>
          </div>
        ))}
        {!list.length && <Empty>{q ? 'No songs match.' : 'No songs yet.'}</Empty>}
      </div>
      {edit && <SongEditor song={edit.song} isNew={edit.isNew} onClose={() => setEdit(null)} />}
    </div>
  );
}
