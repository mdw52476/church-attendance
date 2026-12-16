// "Meeting underway" in the header, on every page staff can open.
import { useEffect, useState } from 'react';
import { SheetsBackend } from '../data/sheetsBackend';
import { useStaff } from './store';
import { STAFF_SCHEMA } from './schema';

const CHECK_EVERY = 30000;
/** A meeting nobody remembered to end stops showing after this long. */
const MAX_HOURS = 12;

interface Underway {
  date: string;
  startedAt: string;
}

/** The meeting that's been started and not ended, if there is one. */
export function underway(meetings: { date?: string; startedAt?: string; endedAt?: string }[]): Underway | null {
  const now = Date.now();
  const m = meetings
    .filter((x) => x.date && x.startedAt && !x.endedAt && now - Date.parse(x.startedAt) < MAX_HOURS * 3600000)
    .sort((a, b) => b.startedAt!.localeCompare(a.startedAt!))[0];
  return m ? { date: m.date!, startedAt: m.startedAt! } : null;
}

/**
 * In Staff Meetings this follows the loaded data, so it changes the moment a meeting starts or ends.
 * Elsewhere that data isn't loaded, so it reads just the list of meetings every 30 seconds.
 */
function useUnderway(sheetId: string, demo: boolean, inStaff: boolean): Underway | null {
  const { db, ready, reload } = useStaff();
  const [live, setLive] = useState<Underway | null>(null);
  const [fresh, setFresh] = useState(false);
  const follow = demo || inStaff;

  // coming back to Staff Meetings: what's in memory may be old, so get the latest before trusting it
  useEffect(() => {
    if (!follow) return setFresh(false);
    let gone = false;
    (ready && !demo ? reload(true) : Promise.resolve()).finally(() => !gone && setFresh(true));
    return () => {
      gone = true;
    };
  }, [follow]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (follow && fresh && ready) setLive(underway(db.Meetings));
  }, [follow, fresh, ready, db.Meetings]);

  useEffect(() => {
    if (follow || !sheetId) return;
    const sheet = new SheetsBackend(sheetId, { Meetings: STAFF_SCHEMA.Meetings });
    let gone = false;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const found = underway((await sheet.loadAll()).Meetings ?? []);
        if (!gone) setLive(found);
      } catch {
        /* just a notice: try again next time */
      }
    };
    // right after leaving Staff Meetings we already know, and a start or end may still be saving
    if (!ready) check();
    const id = setInterval(check, CHECK_EVERY);
    document.addEventListener('visibilitychange', check);
    return () => {
      gone = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [follow, sheetId]); // eslint-disable-line react-hooks/exhaustive-deps

  return live;
}

export function MeetingNotice({ sheetId, demo, inStaff, onOpen }: { sheetId: string; demo: boolean; inStaff: boolean; onOpen: (path: string) => void }) {
  const live = useUnderway(sheetId, demo, inStaff);
  if (!live) return null;
  const since = new Date(live.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <button className="header-live" title={`Staff meeting started at ${since}. Click to open it.`} aria-label={`Staff meeting underway since ${since}. Open it`} onClick={() => onOpen('/staff?date=' + live.date)}>
      <span className="header-dot" />
      <span>
        Meeting<span className="wide"> underway</span>
      </span>
    </button>
  );
}
