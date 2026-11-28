// Three workspaces share one engine: 2025 (provided data), 2026 (simulated status-quo replay), 2027 (simulated plan).
import HISTORY from './data/history-source.js';
import OVERLAY from './data/history-overlay.js';
import PLAN from './data/plan-seed.js';
import { buildWorkspace } from './metrics.js';
import { build2026 } from './replay2026.js';

export const WORKSPACES = {
  original: {
    id: 'original', name: 'CampusFest 2025: original dataset', short: '2025 original data', simulated: false,
    description: 'The provided sponsorship dataset, unchanged (synthetic per the brief). Rules and assumptions are app-added.',
    seed: { ...HISTORY, assumptions: OVERLAY.assumptions, rules: OVERLAY.rules, campaigns: HISTORY.campaigns.map(c => ({ ...c, campaign_type: 'channel', status: 'active' })) },
    appAdded: ['assumptions', 'rules'],
  },
  y2026: {
    id: 'y2026', name: 'CampusFest 2026: status-quo replay (simulated)', short: '2026 replay (simulated)', simulated: true,
    description: 'Simulated: the 2025 playbook repeated a year later (dates +364 days) with a simulated invoice ledger collecting about 70% of signed cash. It is the status-quo baseline the 2027 plan is measured against.',
    get seed() { const v = build2026({ ...HISTORY, assumptions: OVERLAY.assumptions, rules: OVERLAY.rules, campaigns: HISTORY.campaigns.map(c => ({ ...c, campaign_type: 'channel', status: 'active' })) }); Object.defineProperty(this, 'seed', { value: v }); return v; },
    appAdded: ['assumptions', 'rules', 'payments'],
  },
  plan: {
    id: 'plan', name: 'CampusFest Bengaluru 2027: growth plan (simulated week 4)', short: '2027 plan (simulated)', simulated: true,
    description: 'Simulated next-edition campaign running the five bets, frozen at the end of week 4. Use it to test the workflow.',
    seed: PLAN, appAdded: [],
  },
};
export function loadWorkspace(id, overrides = []) {
  const w = WORKSPACES[id];
  if (!w) throw new Error(`Unknown workspace ${id}`);
  return buildWorkspace(w.seed, overrides, { id: w.id, name: w.name, simulated: w.simulated, appAdded: w.appAdded });
}
