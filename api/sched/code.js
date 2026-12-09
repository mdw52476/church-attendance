import { codeHash, configured, currentSession, json, newCode } from '../_session.js';

// POST → a new scheduler coordinator code and its hash. Staff only. The app saves just the hash to
// the coordinator's row; the code is shown once so the admin can pass it on.
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });
  if (!configured()) return json(res, 503, { error: 'not_configured' });
  const s = currentSession(req);
  if (!s || s.role !== 'staff') return json(res, 403, { error: 'staff_only' });
  const code = newCode();
  json(res, 200, { code, hash: codeHash(code), hint: code.slice(-2) });
}
