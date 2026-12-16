import { configured, currentSession, json, mainSheetId, serviceToken } from '../_session.js';

// GET → the plans, songs and who's serving, for volunteers signed in with the team passcode.
// They never get access to the Google Sheet itself, so this is the only data they can see. Each
// column that leaves the server is listed here: no contact details, attendance, away dates,
// coordinator codes or templates.
const DAYS_BACK = 60;
const SHOW = {
  SvcTypes: ['id', 'name', 'time', 'sort', 'active'],
  SvcPlans: ['id', 'kind', 'typeId', 'date', 'time', 'title', 'series', 'notes'],
  SvcItems: ['id', 'planId', 'kind', 'title', 'length', 'person', 'notes', 'av', 'band', 'vocals', 'songId', 'key', 'link', 'sort'],
  SvcTimes: ['id', 'planId', 'label', 'offset', 'time', 'teams'],
  SvcSongs: ['id', 'title', 'artist', 'ccli', 'keys', 'bpm', 'length', 'themes', 'links', 'notes', 'lastUsed', 'active'],
  SchedTeams: ['id', 'name', 'kind', 'sort', 'active'],
  SchedPositions: ['id', 'teamId', 'name', 'slots', 'sort', 'active'],
  SchedAssign: ['id', 'date', 'teamId', 'positionId', 'name', 'status'],
  SchedDates: ['id', 'date', 'title', 'extra'],
};

const on = (v) => String(v ?? '').toUpperCase() !== 'FALSE';

/** Sheet rows → only what volunteers may see. */
export function volunteerView(all, today) {
  const from = new Date(Date.parse(today) - DAYS_BACK * 86400000).toISOString().slice(0, 10);
  const dated = all.SvcPlans.filter((p) => p.id && p.kind !== 'template' && p.date);
  const plans = dated.filter((p) => p.date >= from);
  const planIds = new Set(plans.map((p) => p.id));
  const dates = new Set(plans.map((p) => p.date));
  const teams = all.SchedTeams.filter((t) => t.id && t.kind !== 'weekly' && on(t.active));
  const teamIds = new Set(teams.map((t) => t.id));
  // when each song was last on any plan, including plans too old to send
  const dateOf = new Map(dated.map((p) => [p.id, p.date]));
  const last = new Map();
  for (const i of all.SvcItems) {
    const d = i.songId && dateOf.get(i.planId);
    if (d && d > (last.get(i.songId) || '')) last.set(i.songId, d);
  }
  const keep = {
    SvcTypes: all.SvcTypes,
    SvcPlans: plans,
    SvcItems: all.SvcItems.filter((i) => planIds.has(i.planId)),
    SvcTimes: all.SvcTimes.filter((t) => planIds.has(t.planId)),
    SvcSongs: all.SvcSongs.filter((s) => on(s.active)).map((s) => ({ ...s, lastUsed: [s.lastUsed || '', last.get(s.id) || ''].sort()[1] })),
    SchedTeams: teams,
    SchedPositions: all.SchedPositions.filter((p) => teamIds.has(p.teamId) && on(p.active)),
    SchedAssign: all.SchedAssign.filter((a) => dates.has(a.date) && teamIds.has(a.teamId)),
    SchedDates: all.SchedDates.filter((d) => dates.has(d.date)),
  };
  return Object.fromEntries(Object.entries(SHOW).map(([t, cols]) => [t, keep[t].filter((r) => r.id).map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? ''])))]));
}

const get = (url, token) => fetch(url, { headers: { Authorization: `Bearer ${token}` } });

async function readTables(req) {
  const { token } = await serviceToken('main');
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${await mainSheetId(req)}`;
  const meta = await get(`${base}?fields=sheets.properties.title`, token);
  if (!meta.ok) throw new Error('could not read the sheet (' + meta.status + ')');
  const tabs = new Set(((await meta.json()).sheets || []).map((s) => s.properties.title));
  const want = Object.keys(SHOW).filter((t) => tabs.has(t)); // Services tabs don't exist until staff first open it
  const out = Object.fromEntries(Object.keys(SHOW).map((t) => [t, []]));
  if (!want.length) return out;
  const r = await get(`${base}/values:batchGet?${want.map((t) => 'ranges=' + encodeURIComponent(`'${t}'`)).join('&')}`, token);
  if (!r.ok) throw new Error('could not read the plans (' + r.status + ')');
  const ranges = (await r.json()).valueRanges || [];
  want.forEach((t, n) => {
    const values = ranges[n]?.values || [];
    const head = (values[0] || []).map((h) => String(h).trim());
    out[t] = values.slice(1).map((v) => Object.fromEntries(head.map((h, i) => [h, v[i] ?? ''])));
  });
  return out;
}

let cache = { at: 0, data: null }; // shared by everyone looking at once

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
  if (!configured()) return json(res, 503, { error: 'not_configured' });
  const session = currentSession(req);
  if (!session) return json(res, 401, { error: 'signed_out' });
  if (session.role !== 'team' && session.role !== 'staff') return json(res, 403, { error: 'not_allowed' });
  try {
    if (!cache.data || Date.now() - cache.at > 15000) {
      const tables = volunteerView(await readTables(req), new Date().toISOString().slice(0, 10));
      cache = { at: Date.now(), data: tables };
    }
    json(res, 200, { tables: cache.data });
  } catch (e) {
    console.error('services view', e);
    json(res, 502, { error: 'google_error' });
  }
}
