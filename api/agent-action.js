/**
 * POST /api/agent-action — saves an action the AI assistant proposed, after the cook tapped "כן".
 * Body: { kind: 'add_shortage'|'add_shift_note'|'mark_prep_done', payload }
 * Header: Authorization: Bearer <Firebase ID token>
 * The payload is checked again on the server (api/_agent/actions.js), since it comes back from the phone.
 */
const { requireAuth } = require('./_team');
const { execute } = require('./_agent/actions');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  const token = await requireAuth(req);
  if (!token) return res.status(401).json({ error: 'UNAUTHORIZED' });
  try {
    const message = await execute(req.body?.kind, req.body?.payload, {
      chefId: token.chefId || token.uid,
      displayName: token.displayName,
    });
    return res.status(200).json({ ok: true, message });
  } catch (err) {
    const known = ['BAD_PAYLOAD', 'UNKNOWN_ACTION'].includes(err.message);
    if (!known) console.error('[AgentAction] failed:', err);
    return res.status(known ? 400 : 500).json({ error: known ? err.message : 'SAVE_FAILED' });
  }
};
