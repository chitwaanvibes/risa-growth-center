// Built-in analyst: answers the common questions without Gemini.
// Used when every Gemini key/model is rate-limited, over its daily quota or down, so the copilot never goes dark.
// It runs the same tools the AI uses, so the numbers are identical; it just cannot reason about free-form questions.
import { makeToolRunner } from './tools.js';
import { inr, addDays } from '../public/lib/metrics.js';

const pct = x => (x === null || x === undefined || Number.isNaN(x) ? '—' : `${Math.round(x * 1000) / 10}%`);
const has = (q, ...words) => words.some(w => q.includes(w));
const VERB = { scale: 'Scale', change: 'Change', stop: 'Stop', too_early: 'Too early', hold: 'Hold' };

function campaignIn(q, W) {
  const m = q.match(/\bp0?(\d)\b/i);
  if (m) { const c = W.tables.campaigns.find(c => c.sponsor_campaign_id === `P0${m[1]}`); if (c) return c; }
  return W.tables.campaigns.find(c => q.includes(String(c.campaign_name).toLowerCase()) || String(c.campaign_name).toLowerCase().split(/\s+/).some(w => w.length > 5 && q.includes(w) && !['campaign', 'engine', 'sprint'].includes(w)));
}

export function builtInAnswer({ W, asOf, messages }) {
  const last = [...(messages || [])].reverse().find(m => m?.role === 'user')?.text || '';
  const q = last.toLowerCase();
  const r = makeToolRunner(W, asOf);
  const name = id => `${id} ${W.tables.campaigns.find(c => c.sponsor_campaign_id === id)?.campaign_name || ''}`.trim();
  const ev = W.simulated ? 'Simulated' : 'Evidence';
  const trace = []; const run = (t, a = {}) => { const o = r.run(t, a); trace.push({ tool: t, args: a, summary: 'built-in analyst' }); return o; };
  let reply;

  if (has(q, 'add ', 'create ', 'log ', 'record ', 'update ', 'change the', 'set ', 'mark ', 'raise ') && !has(q, 'task')) {
    reply = `Drafting new or changed records from a free-text request needs the AI model, which is busy right now. You can make the same change directly in **Execute** (+ New deal, + New invoice, + Add spend, + New task) or **Data & settings** (+ Row or Edit on any table); edits are validated and saved instantly. Or ask me again in a minute.`;
  } else if (has(q, 'overdue', 'advance', 'unpaid', 'invoice', 'payment') && !W.tables.payments.length) {
    reply = `This workspace has no invoice or payment records, so overdue advances cannot be measured. ${W.simulated ? '' : 'The 2025 source data records signed deals but not cash received.'} Add invoices in **Data & settings → Invoices & payments** to track them.`;
  } else if (has(q, 'overdue', 'advance', 'unpaid', 'invoice', 'collect', 'payment') && W.tables.payments.length) {
    const now = Date.parse(`${asOf}T23:59:59+05:30`);
    const od = W.tables.payments.filter(p => !p.received_at && Date.parse(p.due_at) < now)
      .map(p => ({ ...p, opp: W.tables.opportunities.find(o => o.opportunity_id === p.opportunity_id) }))
      .map(p => ({ ...p, brand: W.tables.brands.find(b => b.brand_id === p.opp?.brand_id)?.brand_name || p.opportunity_id }))
      .sort((a, b) => b.amount_inr - a.amount_inr);
    const total = od.reduce((s, p) => s + p.amount_inr, 0);
    reply = od.length
      ? `**${od.length} invoice(s) are overdue, ${inr(total)} in total** (as of ${asOf}).\n${od.slice(0, 6).map(p => `- ${p.brand}: ${p.kind} ${inr(p.amount_inr)}, due ${String(p.due_at).slice(0, 10)} (${p.payment_id}) — ${ev}`).join('\n')}`
      : `No invoices are overdue as of ${asOf}. — ${ev}`;
    if (od.length && has(q, 'task', 'follow')) {
      const top = od[0]; const c = W.tables.campaigns.find(c => c.sponsor_campaign_id === top.opp?.sponsor_campaign_id);
      run('propose_action', { action_type: 'create_task', reason: `${top.payment_id} (${inr(top.amount_inr)}) is past due`, title: `Chase ${top.kind} payment ${top.payment_id} from ${top.brand}`, campaign_id: c?.sponsor_campaign_id, opportunity_id: top.opportunity_id, priority: 'P0', due_date: addDays(asOf, 1) });
      reply += `\n\nI drafted a follow-up task for the largest one. Click **Confirm** to save it.`;
    }
  } else if (has(q, 'stop', 'scale', 'should we', 'decision', 'cut', 'kill', 'double down')) {
    const e = run('evaluate_rules');
    reply = `**Rule verdicts as of ${asOf}:**\n${Object.entries(e.decisions || {}).map(([id, d]) => `- **${name(id)}: ${VERB[d.decision] || d.decision}.** ${d.why}. Action: ${d.action}`).join('\n')}\n\nThese come from the scale / change / stop thresholds in Data & settings (Assumption: thresholds set by the team).`;
  } else if (has(q, 'stall', 'revive', 'stuck', 'idle')) {
    const d = run('list_deals', { status: 'stalled', sort_by: 'value', limit: 8 });
    reply = `**${d.total_matching} stalled deal(s), ${inr(d.total_value_inr)} open value** (no stage change for over the stall window).\n${d.deals.map(x => `- ${x.brand} (${x.opportunity_id}, ${name(x.campaign_id)}): ${x.stage.replace(/_/g, ' ')}, ${inr(x.value_inr)}, idle ${x.idle_days} days, owner ${x.owner || '—'}`).join('\n')}`;
    if (d.deals.length && has(q, 'task', 'follow')) {
      const top = d.deals[0];
      run('propose_action', { action_type: 'create_task', reason: `${top.brand} has been idle ${top.idle_days} days at ${top.stage}`, title: `Revive ${top.brand} (${top.opportunity_id}): call and send a dated next step`, campaign_id: top.campaign_id, opportunity_id: top.opportunity_id, priority: 'P1' });
      reply += `\n\nI drafted a task for the biggest one. Click **Confirm** to save it.`;
    }
  } else if (has(q, 'changed', 'last 7', 'this week', 'past week', 'what happened', 'between')) {
    const x = run('explain_change', { from_date: addDays(asOf, -7), to_date: asOf });
    const t = x.total || {};
    reply = `**Last 7 days (${x.from} → ${x.to}):** ${t.brands_worked} brands worked, ${t.meetings_held} meetings, ${t.signed} signed (${inr(t.signed_cash_inr)}), ${inr(t.received_inr)} cash received.\n${(x.by_campaign || []).filter(c => c.signed_cash_inr || c.received_inr || c.brands_worked).slice(0, 5).map(c => `- ${c.id} ${c.name}: ${c.brands_worked} brands, ${inr(c.signed_cash_inr)} signed, ${inr(c.received_inr)} received`).join('\n')}\n\nDeal moves: ${(x.stage_changes || []).length} stage change(s). — ${ev}`;
  } else if (has(q, 'why', 'behind', 'bottleneck', 'weak', 'diagnos', 'problem')) {
    const c = campaignIn(q, W); const d = run('diagnose', c ? { campaign_id: c.sponsor_campaign_id } : {});
    const ok = (d.campaigns || []).filter(k => /^None/.test(k.bottleneck)).map(k => k.campaign_id);
    reply = `**Weakest stage by campaign (as of ${asOf}):**\n${(d.campaigns || []).filter(k => !/^None/.test(k.bottleneck)).map(k => { const s = (k.stages || []).find(x => x.stage === k.bottleneck); return `- **${k.campaign_id} ${k.campaign}:** ${k.bottleneck}${s ? ` — ${pct(s.actual)} vs ${pct(s.benchmark)} ${s.benchmark_type} (n=${Math.round(s.n)})` : ''}`; }).join('\n')}${ok.length ? `\n- No stage below 90% of benchmark: ${ok.join(', ')}` : ''}\n\nOpen **Diagnose → Drill into a campaign** to see the raw records behind each number.`;
  } else {
    const o = run('get_overview'); const p = o.projection || {}; const tg = o.targets || {};
    const target = tg.cash_goal_inr; const gap = target ? target - (p.projected_collected_inr || 0) : null;
    const proj = p.projected_collected_inr_display || inr(p.projected_collected_inr);
    const head = !target ? `Projected cash collection ${proj}.` : gap > 0 ? `Projected cash collection ${proj} against a ${tg.cash_goal_inr_display} cash target: a gap of ${inr(gap)}.` : `On track: projected ${proj} vs a ${tg.cash_goal_inr_display} target.`;
    reply = `**${head}**\n- Signed cash ${o.money?.signed_cash_inr_display}, collected ${o.money?.cash_collected_inr_display || 'not recorded'} — ${ev}\n- Open pipeline ${o.money?.open_cash_pipeline_inr_display} (${o.money?.open_deals} deals, ${o.money?.stalled_deals} stalled), weighted ${o.money?.weighted_pipeline_inr_display} — Assumption (win probabilities)\n- Partnerships signed ${o.funnel?.signed_partnerships} of ${tg.confirmed_partnerships_goal} goal\n- Rule calls: ${Object.entries(o.decisions || {}).map(([id, d]) => `${id} ${d}`).join(', ')}`;
  }
  return { reply, trace, pendingActions: r.pending, model: 'built-in analyst' };
}
