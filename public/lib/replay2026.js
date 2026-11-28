// CampusFest 2026: simulated status-quo replay.
// The 2025 playbook run again one year later (every date moved forward 364 days, so weekdays line up),
// plus a simulated invoice and payment ledger that collects about 70% of signed cash before the festival.
// That 70% is the deck's status-quo baseline (₹20L signed × 70% ≈ ₹14L collected) and the year the 2027 plan has to beat.
import { buildWorkspace, snapshot } from './metrics.js';

const SHIFT_DAYS = 364;
const DAY = 86400000;
const shiftStr = v => {
  const m = typeof v === 'string' && v.match(/^(\d{4}-\d{2}-\d{2})(.*)$/);
  if (!m) return v;
  const d = new Date(Date.parse(`${m[1]}T00:00:00Z`) + SHIFT_DAYS * DAY).toISOString().slice(0, 10);
  return d + m[2];
};
const shiftRow = r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, shiftStr(v)]));
const plus = (iso, days) => new Date(Date.parse(iso) + days * DAY + 19800000).toISOString().slice(0, 10);
// deterministic 0..1 from a string, so the simulated ledger is the same on every load
const rand = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 10000) / 10000; };

export function build2026(source) {
  const seed = {};
  for (const [t, rows] of Object.entries(source)) seed[t] = Array.isArray(rows) ? rows.map(shiftRow) : rows;
  seed.event = seed.event.map(e => ({ ...e, event_name: 'CampusFest 2026' }));
  seed.targets = seed.targets.map(t => ({ ...t, target_version: `${t.target_version} (2026 replay)` }));

  // simulated invoices: 40% advance on signing (due in 7 days), 60% balance two weeks before the festival
  const W = buildWorkspace({ ...seed, payments: [] }, [], { id: 'y2026', simulated: true });
  const event = seed.event[0]; const eventTs = Date.parse(event.event_starts_at);
  const S = snapshot(W, plus(event.event_starts_at, -1), { series: false });
  const signed = S.deals.filter(d => d.stage === 'partner_confirmed' && d.support_type === 'cash' && d.confirmed > 0)
    .sort((a, b) => Date.parse(a.signed_at) - Date.parse(b.signed_at));
  const total = signed.reduce((s, d) => s + d.confirmed, 0); const goal = Math.round(total * 0.7);
  const pays = []; let n = 0; let got = 0;
  const id = () => `PAY${String(++n).padStart(3, '0')}`;
  for (const d of signed) {
    const adv = Math.round(d.confirmed * 0.4 / 500) * 500; const bal = d.confirmed - adv;
    const signedDay = plus(d.signed_at, 1);
    const a = { payment_id: id(), opportunity_id: d.opportunity_id, kind: 'advance', amount_inr: adv,
      invoiced_at: `${signedDay}T11:00:00+05:30`, due_at: `${plus(d.signed_at, 8)}T18:00:00+05:30`, note: 'Simulated (2026 replay)' };
    if (rand(d.opportunity_id) < 0.85) { const late = Math.floor(rand(`${d.opportunity_id}a`) * 12); const r = Math.min(Date.parse(d.signed_at) + (4 + late) * DAY, eventTs - 2 * DAY); a.received_at = `${plus(new Date(r).toISOString(), 0)}T15:00:00+05:30`; got += adv; }
    pays.push(a);
    const balInv = Math.max(Date.parse(a.invoiced_at) + 3 * DAY, eventTs - 14 * DAY);
    pays.push({ payment_id: id(), opportunity_id: d.opportunity_id, kind: 'balance', amount_inr: bal,
      invoiced_at: `${plus(new Date(balInv).toISOString(), 0)}T11:00:00+05:30`, due_at: `${plus(event.event_starts_at, -3)}T18:00:00+05:30`, note: 'Simulated (2026 replay)' });
  }
  // receive balances, earliest signers first, until collections reach the 70% status-quo rate
  for (const p of pays.filter(p => p.kind === 'balance')) {
    if (got + p.amount_inr > goal * 1.02) continue;
    p.received_at = `${plus(event.event_starts_at, -2 - Math.floor(rand(p.payment_id) * 4))}T15:00:00+05:30`; got += p.amount_inr;
  }
  seed.payments = pays;
  return seed;
}
