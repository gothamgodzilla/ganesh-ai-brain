# Agent Wrapper — GANESH ∞ Evidence Governor

The agent wrapper turns the Ganesh Second Brain from a state-machine skeleton into working,
governed sub-agents. Every request runs one cycle through the Main flow and six governor layers.
**The wrapper never executes actions.** It produces drafts and proposals; consequential proposals
wait for a human decision in the dashboard.

```
request ─▶ listening ─▶ understanding ─▶ routing ─▶ acting ─▶ verifying ─▶ responding
                         L2 routing        URL evidence  L1 agent   L3 · L4 · L5 · L6
                                                         ▲            │
                                                         └─ revise ◀──┘ (critic feedback, bounded)
```

| Layer | Where | What it does |
|---|---|---|
| L1 Liquid Neural Core | `agent/wrapper.mjs` | Sub-agent generates a structured draft: summary, output, claims + evidence, confidence, proposed actions |
| L2 Adaptive Routing | `agent/router.mjs` | Deterministic rules choose ContentMonetization, FeatureEvaluator, NemesisBuilder or GaneshCore. Competing matches lower confidence. Optional LLM fallback (`GANESH_ROUTER_LLM=1`) |
| L3 Uncertainty Estimation | `agent/governor.mjs` | Interval from three signals: self-confidence, evidence coverage, routing confidence |
| L4 Selective Risk Gate | `agent/governor.mjs` | Fails if the interval is too wide **or** the lower bound is too low. Width alone can fail acceptance |
| L5 Recursive Critic | `agent/governor.mjs` | Independent critic call (optionally a different model) plus a deterministic "every claim needs evidence" check. Failures trigger up to `GANESH_MAX_REVISIONS` revisions |
| L6 Human Authorization | `agent/clerk-rules.mjs` | Clerk policy as code: spending, trades/wallets, master auth key, publishing/sending, the 16+ gate, removal. Model output cannot downgrade it |

## Verdicts

| Verdict | Meaning |
|---|---|
| `ADVISORY` | Passed L1–L5, nothing consequential proposed. Safe to read and use as advice |
| `AWAITING_HUMAN` | Passed L1–L5 but the request or a proposal hits a Clerk category. Needs a human yes |
| `RESEARCH_ONLY` | Failed a gate (or errored). Draft research only, no promotion |
| `APPROVED` / `REJECTED` | A human decided in the dashboard. Approval is recorded; execution is up to a separate executor |

## Use it

### HTTP (Vercel / Replit / local)

```bash
# Run (API_INTERNAL_KEY or a dashboard session)
curl -s https://ganesh.guru/api/agent/run \
  -H "Authorization: Bearer $API_INTERNAL_KEY" -H 'content-type: application/json' \
  -d '{"input":"Evaluate 3 features for Mangasm: episodic unlocks, creator tipping, offline reading"}'

# Approve or reject (dashboard session ONLY — the internal key gets 403)
curl -s https://ganesh.guru/api/agent/runs/$RUN_ID/decision \
  -H "Authorization: Bearer $DASHBOARD_VIEW_TOKEN" -H 'content-type: application/json' \
  -d '{"decision":"approve","note":"ok to publish"}'
```

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/agent` | machine or human | Provider, critic, store, agents |
| `POST /api/agent/run` | machine or human | `{ input, agent?, payload? }` → governed run |
| `GET /api/agent/runs` | machine or human | Recent runs |
| `GET /api/agent/runs/:id` | machine or human | Full run: result, governor report, trace, approval |
| `GET /api/agent/insights` | machine or human | Per-agent pass rate, latency, failing gates (recursive-improvement feed) |
| `POST /api/agent/runs/:id/decision` | **human only** | `{ decision: "approve" \| "reject", note? }` |

Keep `API_INTERNAL_KEY` and `DASHBOARD_VIEW_TOKEN` different, or a machine could act as the human.

### CLI

```bash
npm run agent -- "SEO content plan for Mangasm.app launch week"
npm run agent -- --agent NemesisBuilder "https://example.com"
npm run agent -- --json "What is a liquid neural network?"
```

### MCP (Claude Code, Cursor, any MCP client)

```json
{
  "mcpServers": {
    "ganesh-brain": {
      "command": "node",
      "args": ["/absolute/path/to/ganesh-ai-brain/mcp/ganesh-mcp-server.mjs"],
      "env": { "GANESH_LLM_PROVIDER": "anthropic", "GANESH_LLM_MODEL": "<model id>", "ANTHROPIC_API_KEY": "<key>" }
    }
  }
}
```

Tools: `ganesh_list_agents`, `ganesh_spawn_subagent`, `ganesh_get_run`, `ganesh_insights`.
There is intentionally no approve tool. Set `GANESH_MCP_MODE=remote` with `GANESH_AI_BRAIN_URL` and
`API_INTERNAL_KEY` to route MCP calls through the deployed brain instead of running locally.

### TypeScript orchestrator

```ts
import { GaneshOrchestrator } from "./src/ganeshOrchestrator";
const ganesh = new GaneshOrchestrator();
const run = await ganesh.handle("Build a nemesis of https://example.com");
await ganesh.delegate("FeatureEvaluator", { features: ["a", "b", "c"] });
```

`handle()` runs the governed cycle, then drives a fresh XState actor (Main / Safety / Memory /
AgentOrchestrator) with the result, so the parallel Safety region can still veto.

## Configure

Set `GANESH_LLM_PROVIDER` (`anthropic`, `openai`, `openrouter`, `xai`, `perplexity`, `custom`) and
`GANESH_LLM_MODEL`, plus that provider's key. Without them the wrapper uses the deterministic `mock`
provider, which is useful for tests and wiring but returns placeholder answers.
See `.env.example` for thresholds, critic model, and rate limits.

Apply `supabase/migrations/20261210000000_brain_agent_runs.sql` to persist runs in Supabase;
otherwise runs are stored as JSON in `data/agent-runs/` (or `/tmp` on Vercel, which is not durable).

## Known limits

- Clerk rules are keyword-based and intentionally over-inclusive: "remove friction" will ask for a human.
- URL evidence is a plain-text read of public HTTPS pages (no JavaScript rendering, 200 KB cap).
- Rate limiting is in-memory per instance, like the rest of brain-server.
