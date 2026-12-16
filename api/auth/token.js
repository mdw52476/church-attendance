import { configured, coordinatorStillValid, currentSession, json, serviceAccount, serviceToken } from '../_session.js';

// Returns a 1-hour Google access token for the app's service account, to signed-in devices only.
// Staff devices get the staff service account when one is configured. Coordinators are re-checked
// against the sheet, so removing one (or giving them a new code) signs them out.
export default async function handler(req, res) {
  if (!configured()) return json(res, 503, { error: 'not_configured' });
  const session = currentSession(req);
  if (!session) return json(res, 401, { error: 'signed_out' });
  // Team volunteers only look at plans (services/view.js), so they never get a token.
  if (session.role === 'team') return json(res, 200, { role: 'team', name: session.name });
  try {
    if (session.role === 'coordinator' && !(await coordinatorStillValid(req, session))) return json(res, 401, { error: 'signed_out' });
    const which = session.role === 'staff' ? 'staff' : 'main';
    const t = await serviceToken(which);
    json(res, 200, {
      access_token: t.token,
      expires_in: Math.max(60, t.exp - Math.floor(Date.now() / 1000)),
      name: session.name,
      role: session.role,
      cid: session.cid || '',
      account: serviceAccount(which).client_email,
    });
  } catch (e) {
    json(res, 502, { error: 'google_error', message: String(e.message || e) });
  }
}
