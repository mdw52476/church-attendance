import { SESSION_COOKIE, configured, coordinatorForCode, json, passcodeRole, passcodeVersion, readJsonBody, seal, setCookie } from '../_session.js';

// POST { name, passcode } → signs this device in (stays signed in until sign-out or the passcode changes).
// The church passcode signs in a volunteer; the staff passcode signs in staff (Attendance + Staff Meetings).
// The team passcode (band, vocals, tech, hosts) opens Services to look at only.
// A scheduler coordinator's own code signs them in to the Scheduler, under the name an admin gave them.
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });
  if (!configured()) return json(res, 503, { error: 'not_configured' });
  const { name, passcode } = await readJsonBody(req);
  const who = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!who) return json(res, 400, { error: 'name_required' });
  const role = passcodeRole(passcode);
  if (role) {
    setCookie(res, SESSION_COOKIE, seal({ name: who, role, pv: passcodeVersion(role), t: Date.now() }));
    return json(res, 200, { ok: true, name: who, role });
  }
  let coord = null;
  try {
    coord = await coordinatorForCode(req, passcode);
  } catch {
    coord = null;
  }
  if (coord) {
    setCookie(res, SESSION_COOKIE, seal({ name: coord.name, role: 'coordinator', cid: coord.id, ch: coord.codeHash, t: Date.now() }));
    return json(res, 200, { ok: true, name: coord.name, role: 'coordinator' });
  }
  await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
  json(res, 401, { error: 'wrong_passcode' });
}
