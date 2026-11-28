// POST /api/chat {ws, asOf, messages:[{role:'user'|'model', text}]}
// -> {reply, trace (tools used), pendingActions (drafts awaiting confirmation), model}
import { readJson, send, WS_IDS } from '../lib/http.js';
import { getOverrides } from '../lib/store.js';
import { loadWorkspace } from '../public/lib/workspaces.js';
import { calendar } from '../public/lib/metrics.js';
import { runCopilot } from '../lib/copilot.js';

// Same question on the same data within 15 minutes → reuse the answer (saves Gemini quota at peak times).
const CACHE = new Map(); const TTL = 15 * 60 * 1000;
const cacheKey = (ws, asOf, ov, msgs) => JSON.stringify([ws, asOf, ov.length, ov[ov.length - 1]?.updated_at || '', msgs.map(m => [m.role, m.text])]);

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  try {
    const body = await readJson(req);
    if (!WS_IDS.includes(body.ws)) return send(res, 400, { error: 'Unknown workspace' });
    const ov = await getOverrides(body.ws);
    const W = loadWorkspace(body.ws, ov); // always the latest saved data
    const asOf = /^\d{4}-\d{2}-\d{2}$/.test(body.asOf || '') ? body.asOf : calendar(W).defaultAsOf;
    const k = cacheKey(body.ws, asOf, ov, (body.messages || []).filter(m => m && m.text));
    const hit = CACHE.get(k);
    if (hit && Date.now() - hit.at < TTL) return send(res, 200, { ...hit.out, cached: true });
    const out = await runCopilot({ W, asOf, messages: body.messages });
    if (out.reply && !out.fallback && !(out.pendingActions || []).length) {
      CACHE.set(k, { at: Date.now(), out });
      if (CACHE.size > 200) CACHE.delete(CACHE.keys().next().value);
    }
    return send(res, out.error ? 502 : 200, out);
  } catch (e) {
    return send(res, 500, { error: e.message || String(e) });
  }
}
