// Shared helpers for the sign-in endpoints (files starting with "_" are not routes on Vercel).
//
// How sign-in works:
//   • The app reaches the Google Sheet as its own Google "service account" (a robot account the sheet
//     is shared with). Volunteers never sign in to Google.
//   • Volunteers sign in with their name + the church passcode (POST /api/auth/login). They get an
//     encrypted HttpOnly cookie and stay signed in on that device until they sign out.
//   • /api/auth/token hands a signed-in device a short-lived (1 hour) Google access token for the
//     service account, so the app can read/write the sheet directly.
//   • Changing APP_PASSCODE signs everyone out (their cookie no longer matches).
//   • Staff (Matt, Brandon, Kaleigh) sign in the same way with the staff passcode instead. That also
//     opens the Staff Meetings part of FC Hub. Changing STAFF_PASSCODE signs out staff devices only.
//
// Env vars (Vercel → Project → Settings → Environment Variables):
//   GOOGLE_SERVICE_ACCOUNT_JSON  the service account's JSON key file contents (Sensitive)
//   APP_PASSCODE                 the church passcode volunteers type to sign in (Sensitive)
//   STAFF_PASSCODE               the staff passcode (opens Attendance + Staff Meetings) (Sensitive)
//   TEAM_PASSCODE                optional: for band, vocals, tech and hosts. Opens Services to look at only;
//                                these devices never get a Google access token (see services/view.js). (Sensitive)
//   GOOGLE_STAFF_SERVICE_ACCOUNT_JSON  optional: a second service account used only by staff devices.
//                                If set, share the staff sheet with ONLY this account (and the attendance
//                                sheet with both) so volunteer devices can't reach staff data at all.
//   SESSION_SECRET               optional extra key material for cookie encryption
//
// Scheduler coordinators (people outside staff who run a team's schedule) sign in with their own
// code instead of a passcode. An admin makes the code in the app (POST /api/sched/code); only a
// keyed hash of it is stored, in the SchedCoordinators tab of the attendance sheet. Removing the
// coordinator or making a new code signs that person out within a minute.

import crypto from 'node:crypto';

export const SESSION_COOKIE = 'ca_session';
const COOKIE_AGE = 400 * 24 * 3600; // browsers cap cookies at ~400 days
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

export function serviceAccount(which = 'main') {
  const raw = ((which === 'staff' && process.env.GOOGLE_STAFF_SERVICE_ACCOUNT_JSON) || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const sa = JSON.parse(text);
    return sa.client_email && sa.private_key ? sa : null;
  } catch {
    return null;
  }
}

const PASSCODE_ENV = { staff: 'STAFF_PASSCODE', team: 'TEAM_PASSCODE', volunteer: 'APP_PASSCODE' };
const passcode = (role = 'volunteer') => (process.env[PASSCODE_ENV[role]] || '').trim();

export function configured() {
  return !!(serviceAccount() && passcode());
}

function key() {
  const sa = serviceAccount();
  return crypto
    .createHash('sha256')
    .update('church-attendance-session:' + (process.env.SESSION_SECRET || '') + ':' + (sa?.private_key || ''))
    .digest();
}

/** Short fingerprint of the current passcode; stored in the cookie so changing the passcode signs everyone out. */
export function passcodeVersion(role = 'volunteer') {
  return crypto.createHash('sha256').update({ staff: 'spv:', team: 'tpv:', volunteer: 'pv:' }[role] + passcode(role)).digest('hex').slice(0, 16);
}

function sameSecret(attempt, secret) {
  const a = crypto.createHash('sha256').update(String(attempt || '').trim()).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b) && secret !== '';
}

/** 'staff', 'volunteer', 'team', or null for a wrong passcode. */
export function passcodeRole(attempt) {
  if (sameSecret(attempt, passcode('staff'))) return 'staff';
  if (sameSecret(attempt, passcode('volunteer'))) return 'volunteer';
  if (sameSecret(attempt, passcode('team'))) return 'team';
  return null;
}

export function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}

export function unseal(s) {
  try {
    const b = Buffer.from(s, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch {
    return null;
  }
}

export function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

export function setCookie(res, name, value, maxAge = COOKIE_AGE) {
  res.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
}

/** The signed-in person, or null. Coordinators are checked against the sheet in token.js. */
export function currentSession(req) {
  const s = unseal(readCookie(req, SESSION_COOKIE));
  if (!s || !s.name) return null;
  if (s.role === 'coordinator') return s.cid && s.ch ? s : null;
  const role = s.role === 'staff' || s.role === 'team' ? s.role : 'volunteer';
  if (role === 'team' && !passcode('team')) return null; // team sign-in turned off
  if (s.pv !== passcodeVersion(role)) return null;
  return { ...s, role };
}

export function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    return {};
  }
}

// ---- service-account access token (cached per server instance) ----
const cached = {}; // which -> { token, exp }

export async function serviceToken(which = 'main') {
  const c = cached[which];
  if (c && c.exp - 120 > Date.now() / 1000) return c;
  const sa = serviceAccount(which);
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: sa.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error_description || body.error || 'service account token failed');
  cached[which] = { token: body.access_token, exp: now + Number(body.expires_in || 3600) };
  return cached[which];
}

// ---- scheduler coordinator codes ----
const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L

export const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function newCode() {
  let c = '';
  for (const b of crypto.randomBytes(8)) c += CODE_CHARS[b % CODE_CHARS.length];
  return c.slice(0, 4) + '-' + c.slice(4);
}

/** Keyed hash of a code (so the sheet never holds a usable code). */
export function codeHash(code) {
  return crypto.createHmac('sha256', key()).update('coord:' + normCode(code)).digest('hex').slice(0, 32);
}

export async function mainSheetId(req) {
  if (process.env.SPREADSHEET_ID) return process.env.SPREADSHEET_ID.trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const r = await fetch(`https://${host}/config.json`, { cache: 'no-store' });
  const j = await r.json();
  return j.spreadsheetId;
}

let coordCache = { at: 0, rows: null };

/** Rows of the SchedCoordinators tab (cached for a minute unless fresh). */
export async function coordinatorRows(req, fresh = false) {
  if (!fresh && coordCache.rows && Date.now() - coordCache.at < 60000) return coordCache.rows;
  const { token } = await serviceToken('main');
  const id = await mainSheetId(req);
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent("'SchedCoordinators'")}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 400) return []; // tab not made yet
  if (!r.ok) throw new Error('could not read coordinators (' + r.status + ')');
  const values = (await r.json()).values || [];
  const head = (values[0] || []).map((h) => String(h).trim());
  const rows = values.slice(1).map((v) => Object.fromEntries(head.map((h, i) => [h, v[i] ?? ''])));
  coordCache = { at: Date.now(), rows };
  return rows;
}

const isActive = (r) => r.id && r.codeHash && String(r.active).toUpperCase() !== 'FALSE';

/** The coordinator whose code this is, or null. */
export async function coordinatorForCode(req, attempt) {
  if (normCode(attempt).length !== 8) return null;
  const h = Buffer.from(codeHash(attempt));
  const rows = await coordinatorRows(req, true);
  return rows.find((r) => isActive(r) && r.codeHash.length === h.length && crypto.timingSafeEqual(Buffer.from(r.codeHash), h)) || null;
}

/** Is this signed-in coordinator still authorized (not removed, code not replaced)? */
export async function coordinatorStillValid(req, s) {
  const rows = await coordinatorRows(req);
  return rows.some((r) => isActive(r) && r.id === s.cid && r.codeHash === s.ch);
}
