# Sponsor Growth Center: architecture

**Author:** Aditya Biswas (23HS10003, IIT Kharagpur). RISA Labs Growth APM assignment, Challenge B (sponsorship cash collected before the festival, Bengaluru).
**Live app:** https://risa-growth-center-rho.vercel.app · **Repo:** https://github.com/chitwaanvibes/risa-growth-center

This document covers the front end, the back end, the data model, the analytics engine, the AI copilot (including what happens when Gemini is busy or out of quota) and deployment. It is written for a reviewer who wants to know how the app works and where each part lives.

---

## 1. System at a glance

```mermaid
flowchart LR
  subgraph Browser["Browser (static SPA, vanilla JS)"]
    UI["app.js<br/>Overview · Diagnose · Decide · Execute · Data"]
    ENG["metrics.js<br/>analytics engine"]
    VAL["ops.js + schema.js<br/>validation"]
    TOUR["tour.js<br/>guided tour"]
    UI --> ENG
    UI --> VAL
  end

  subgraph Vercel["Vercel"]
    STATIC["public/ (CDN)"]
    DATA["/api/data<br/>read + save edits"]
    CHAT["/api/chat<br/>AI Growth Analyst"]
  end

  subgraph Server["Server modules (lib/)"]
    STORE["store.js<br/>Supabase or file"]
    COP["copilot.js<br/>Gemini loop, key + model failover"]
    TOOLS["tools.js<br/>12 analysis tools"]
    FB["fallback.js<br/>built-in analyst"]
  end

  SB[("Supabase Postgres<br/>app_records · app_log")]
  GEM["Google Gemini API"]

  Browser -- "GET page + JS" --> STATIC
  UI -- "GET/POST JSON" --> DATA
  UI -- "POST question" --> CHAT
  DATA --> VAL
  DATA --> STORE --> SB
  CHAT --> STORE
  CHAT --> COP --> GEM
  COP --> TOOLS --> ENG
  COP -- "busy / quota" --> FB --> TOOLS
```

The key design choice: **one analytics engine, three users.** `public/lib/metrics.js` is plain ES-module JavaScript with no dependencies. The browser imports it to draw the dashboard, the API imports the same file to validate edits, and the AI copilot's tools call it to answer questions. A number on a card and the same number in a copilot answer come from the same function on the same data.

## 2. Repository map

| Path | Role |
|---|---|
| `public/index.html` | Shell: header, sidebar, main, copilot panel, dialog. Sets the theme before first paint (no flash). |
| `public/app.js` | The single-page app: state, rendering of all five modules, forms, optimistic saving, copilot panel, profile menu and sign-in. |
| `public/app.css` | Design system "Nebula": tokens for light and dark themes, layout, container queries, motion, charts, tour. |
| `public/tour.js` | 14-step guided tour (spotlight, docked controls, keyboard support). |
| `public/lib/schema.js` | Single source of truth for tables, keys, field types, enums and references. |
| `public/lib/metrics.js` | Analytics engine: workspace builder, snapshots as of any date, funnel, projection, rules, bottlenecks, drivers, budget what-if, data quality. |
| `public/lib/ops.js` | Validation of edits (types, enums, referential integrity) shared by browser and server. |
| `public/lib/workspaces.js` | Workspace registry: 2025 original, 2026 replay, 2027 plan. |
| `public/lib/replay2026.js` | Builds the simulated 2026 status-quo year from the 2025 data. |
| `public/lib/data/*` | Read-only seed data: 2025 source (from the workbook), app-added rules/assumptions, simulated 2027 plan. |
| `api/data.js` | `GET` saved edits + activity log; `POST` save (validated) or reset. |
| `api/chat.js` | `POST` a conversation; returns the answer, the tools used and any drafted changes. Short-lived answer cache. |
| `lib/store.js` | Persistence: Supabase REST in production, `.data/store.json` locally. |
| `lib/copilot.js` | Gemini function-calling loop, model and API-key failover, time budget, fallback hand-off. |
| `lib/tools.js` | The 12 tool declarations and implementations, including `propose_action`. |
| `lib/fallback.js` | Built-in analyst used when Gemini cannot answer. |
| `lib/http.js` | JSON helpers, edit passcode check, workspace allow-list. |
| `supabase/setup.sql` | Two tables, row-level security on, no public policies. |
| `scripts/` | Local dev server, 2025 workbook importer, 2027 plan seeder. |
| `test/run.js` | 27 checks: audited 2025 figures, no future data leaking into past snapshots, validation, tools, Gemini loop, failover, fallback, copilot record creation. |

## 3. Front end

**Stack.** Vanilla JavaScript ES modules, no framework and no build step. Vercel serves `public/` straight from its CDN. The whole app is about 3,500 lines.

**State and rendering.** `app.js` keeps one state object `st` (workspace, as-of date, saved overrides, current tab, filters, chat per workspace). Any change recomputes the workspace and snapshot, then re-renders the main area from template strings. Charts are SVG drawn at the container's real pixel width and redrawn on resize.

```mermaid
flowchart TD
  A["User action<br/>(click, form, copilot Confirm)"] --> B["save(ops)"]
  B --> C["Validate in browser (ops.js)"]
  C -->|invalid| X["Inline error, nothing changes"]
  C -->|valid| D["Apply to st.overrides at once<br/>recompute() + render()"]
  D --> E["Toast 'Saved'"]
  D --> F["POST /api/data in background<br/>(queued, in order)"]
  F -->|ok| G["Done"]
  F -->|fails| H["Undo the local change<br/>toast 'Not saved, change undone'"]
```

**Optimistic saving.** A save updates the screen immediately and writes to the server in the background, in order. If the server rejects the write, the change is rolled back and the user is told. The copilot waits for pending writes before it reads data, so it always sees the latest change. This removed the 3–4 second lag on "Turn into task".

**Modules.**
- **Overview (Measure):** headline tiles, sponsor funnel, cash funnel, weekly pace, a projection bridge ("How the projection is built") and campaign performance. The sidebar campaign pulse ring animates only on first load.
- **Diagnose:** a view selector (bottlenecks, campaign deep-dive, portfolio conversion, industry, what changed, stalled deals, data quality) and a campaign filter. Clicking a campaign or a funnel stage opens the raw records behind it: brands, interactions, deals and payments. You can search, sort and export them to CSV.
- **Decide:** scale / change / stop calls from editable rules, budget efficiency, budget what-if, the five bets.
- **Execute:** owner workload, tasks, deals, invoices and payments, campaigns and budgets, spend.
- **Data & settings:** every table is editable, with CSV import and export, assumptions, the activity log and reset.

**Theming.** All colours are CSS custom properties, with a dark set under `:root[data-theme="dark"]`. That includes the sidebar, which used to stay navy in light mode. The choice is saved per browser.

**Responsive.** Container queries plus three breakpoints. On phones the sidebar becomes a bottom tab bar, the copilot opens full screen and the account menu moves to the header avatar. Tables stack secondary values so they fit beside the copilot panel.

**Profile menu and sign-in.** Clicking the name in the sidebar (or the avatar on mobile) opens a menu with: profile details, day/night mode, replay tour, open the analyst, the architecture document, the source code, and sign out. Signing out shows a sign-in screen and clears any stored edit passcode. It is a demo account with no password. Real write protection is the server-side `APP_PASSCODE`.

## 4. Back end

**Serverless functions on Vercel** (Node 20, `maxDuration` 120 s):

| Endpoint | Request | Response |
|---|---|---|
| `GET /api/data?ws=` | — | saved overrides, activity log, store mode, whether AI and passcode are configured |
| `POST /api/data` | `{ws, action:'save', ops, actor, summary}` | `{ok, saved, ops}` or `422` with validation errors |
| `POST /api/data` | `{ws, action:'reset'}` | drops all edits for the workspace |
| `POST /api/chat` | `{ws, asOf, messages}` | `{reply, trace, pendingActions, model, fallback?, notice?, cached?}` |

**Security.**
- Supabase tables have row-level security on and no policies, so browser keys can do nothing. Only the server holds the secret key.
- The Gemini key lives only in Vercel environment variables.
- Writes can require `x-app-passcode` when `APP_PASSCODE` is set.
- Every write is validated on the server again (it never trusts the browser).
- Text inside the data is treated as data, never as instructions, by the copilot.

## 5. Data model and workspaces

Seed data is read-only and ships with the code. Edits are stored as **full rows** layered on top:

```
app_records(ws, tbl, id, data jsonb, deleted bool, updated_at)   primary key (ws, tbl, id)
app_log(id, ws, actor, summary, at)
```

`buildWorkspace(seed, overrides)` merges them: a saved row replaces the seed row with the same key, `deleted` hides it, and new keys are added. "Reset" deletes the workspace's rows and restores the original. History tables (`opp_history`, `qualification`) are append-only versions, so a deal's stage on any past date can be reconstructed.

Tables (from `schema.js`): event, targets, brands, contacts, campaigns, interactions, qualification, opportunities, opp_history, activations, payments, spend, tasks, rules, assumptions, pace.

| Workspace | What it is | Label in app |
|---|---|---|
| `original` | The provided 2025 dataset, cleaned of import-retry duplicates. Rules and assumptions are app-added. | Evidence |
| `y2026` | **Simulated status-quo replay:** the 2025 playbook repeated a year later (dates moved +364 days so weekdays match). It adds a simulated invoice ledger: 40% advance on signing, 60% balance two weeks before the festival, about 70% collected before the event (₹14.3L of ₹20L). This is the baseline the 2027 plan has to beat, and it connects 2025 to 2027. | Simulated |
| `plan` | Simulated 2027 campaign running the five bets, frozen at week 4 (14 Feb 2027). | Simulated |

**No look-ahead.** `snapshot(W, asOf)` drops every record after the end of the chosen India-time day, so a past date never sees future data. The tests check this.

## 6. Analytics engine (metrics.js)

- **Funnel:** brands worked → replied → meetings → qualified → opportunities → proposal → signed, plus the cash funnel ₹ in play → expected → signed → invoiced → collected.
- **Projection:** collected + collection rate × (unpaid signed + weighted open pipeline + expected new deals). Weighted pipeline uses stage win probabilities, halved for stalled deals. Expected new deals use the recent brand run-rate until sourcing closes, valued per brand. That value blends observed and plan figures, with the plan counted as 10 brands' worth of evidence.
- **Rules:** each campaign has a primary metric and optional guardrails with scale / stop thresholds and a minimum sample. Below the minimum the call is "too early". A breached guardrail turns Scale into Change and Change into Stop.
- **Bottlenecks:** each stage is compared with the plan, or with the portfolio average when there is no plan. Meeting → signed counts only meetings old enough to have closed.
- **Drivers and what changed:** deltas by campaign between two dates and a projection bridge.
- **Budget what-if:** a marginal model, capped by the receiving campaign's headroom.

## 7. AI Growth Analyst (copilot)

```mermaid
sequenceDiagram
  participant U as User
  participant B as Browser
  participant A as /api/chat
  participant G as Gemini
  participant T as tools.js (engine)
  U->>B: question
  B->>B: wait for pending saves
  B->>A: ws, asOf, last 16 messages
  A->>A: load latest saved data · check 15-min cache
  loop up to 8 steps, 100 s budget
    A->>G: system prompt + tools + conversation
    G-->>A: function calls
    A->>T: run tools on the same engine
    T-->>A: JSON results (with exact campaign names)
  end
  G-->>A: final answer
  A-->>B: reply + "Data used" trace + drafted changes
  U->>B: Confirm / Edit / Cancel
  B->>B: optimistic save (validated)
```

**Tools (12):** get_overview, get_campaigns, diagnose, explain_change, list_deals, evaluate_rules, query_table (filter / group / aggregate any table), calculate (exact arithmetic), list_tasks, simulate_budget_shift, get_data_catalog, propose_action.

**Creating and updating records from chat.** `propose_action` drafts changes; nothing is saved until the user clicks **Confirm**. Supported:

| Action | What it does |
|---|---|
| `create_task`, `update_task` | new task, or change status / owner / due date / priority |
| `add_brand` | new sponsor brand, optionally with a contact |
| `add_deal` | new opportunity with stage and value; creates the brand if it is new |
| `record_deal_stage` | new dated stage and/or value for a deal |
| `log_interaction` | outreach, reply, meeting booked or held, intro, opt-out |
| `add_invoice`, `record_payment` | raise an invoice; mark one received |
| `log_spend` | campaign spend entry |
| `update_campaign`, `update_rule` | budget, status, owner; rule thresholds |
| `update_record`, `create_record` | any field of any table (checked against the schema) |

Every draft is checked against the schema and references before it is shown. The **Edit** button opens a form built from the schema for any record type, and the edited version is validated again before saving. The panel's intro text and suggestion chips tell users the copilot can do this.

**Answer quality rules (system prompt).**
- Label every point as Evidence, Simulated or Assumption.
- Quote sample sizes and flag thin evidence.
- Check the data catalog before saying data is missing.
- No causal claims.
- Copy money values exactly as the tools format them.
- Never say a change was saved unless the user confirmed it.

### 7.1 When Gemini is busy or out of quota

Peak-time overload (HTTP 503), per-minute or per-day quota (HTTP 429) and slow responses are expected on free tiers. The copilot degrades in layers instead of failing:

1. **Model failover.** Tries `gemini-3.8-flash`, then `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-flash-latest`, `gemini-flash-lite-latest` (configurable with `GEMINI_MODELS`). The first call to each model has an 8 s limit, so a stuck model is skipped quickly.
2. **API-key rotation.** `GEMINI_API_KEYS=key1,key2,...` (keys from separate Google projects) are tried in turn, so one project's daily limit does not stop the copilot.
3. **Cooldowns.** An overloaded model+key pair is skipped for 3 minutes. A daily-quota error skips it for an hour, so later questions don't waste time on it.
4. **Answer cache.** The same question on the same data within 15 minutes is answered from memory without calling Gemini. The cache key includes the latest edit, so any change to the data invalidates it.
5. **Built-in analyst.** If no model can answer, `fallback.js` answers the common questions with the same tools: on track and gap, scale / stop, bottlenecks, overdue invoices, stalled deals, and what changed this week. It can draft a follow-up task. The answer carries a visible notice: *"Gemini is busy or has hit its daily free limit, so the built-in analyst answered instead…"* Free-form requests to create records point the user to the matching buttons in Execute or Data & settings.
6. **Time budget.** Each turn stops at 100 s (the function limit is 120 s), so the user always gets an answer or a clear message, never a timeout page.

The dashboards never depend on Gemini. Every chart, table and decision works with AI switched off.

## 8. Deployment and operations

```mermaid
flowchart LR
  Dev["VS Code<br/>npm run dev · npm test"] --> GH["GitHub main"]
  GH -->|auto deploy ~40 s| V["Vercel<br/>static + /api functions"]
  V --> SB[("Supabase")]
  V --> GM["Gemini API"]
```

**Environment variables (Vercel):**

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` | Supabase secret key |
| `GEMINI_API_KEY` | Gemini key |
| `GEMINI_API_KEYS` (optional) | Comma-separated extra keys, rotated on quota errors |
| `GEMINI_MODELS` (optional) | Comma-separated model fallback order |
| `GEMINI_THINKING` (optional) | Gemini thinking level; defaults to low |
| `APP_PASSCODE` (optional) | Required passcode for edits |

Locally, edits are saved to `.data/store.json`. On Vercel without Supabase, data stays in memory and the header pill says "Not persistent".

**Quality gates.**
- `npm test`: 27 checks, including 2025 figures audited independently in pandas.
- Playwright screenshots at 1440 / 1024 / 390 px in light and dark themes for every module.
- A check that no table overflows beside the copilot panel.
- The tour runs through end to end.

## 9. Known limits and next steps

- The 2025 source data has no cash received, spend, loss reasons or attendee impact. The app says so; the 2026 and 2027 workspaces are simulated and labelled as such.
- Sign-in is a single demo profile. For production, use Supabase Auth with per-user roles and row-level security policies per organisation.
- The answer cache is per serverless instance. A shared cache (Supabase table or Vercel KV) would raise hit rates at peak.
- The built-in analyst covers common intents only. With more time, intent matching could be widened and record drafting added for structured phrases.
