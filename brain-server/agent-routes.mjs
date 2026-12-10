// HTTP surface for the Ganesh agent wrapper.
//   GET  /api/agent              → wrapper status + agents         (machine or human)
//   POST /api/agent/run          → run one governed cycle          (machine or human)
//   GET  /api/agent/runs         → recent runs                     (machine or human)
//   GET  /api/agent/runs/:id     → one run with governor report    (machine or human)
//   GET  /api/agent/insights     → recursive-improvement stats     (machine or human)
//   POST /api/agent/runs/:id/decision → approve | reject           (HUMAN dashboard session only)
import { verifyInternalToken, internalAuthConfigured } from './internal-auth.mjs';
import { verifyDashboardAccess } from './dashboard-auth.mjs';
import { createRateLimiter } from './rate-limit.mjs';
import { getGaneshAgent } from '../agent/wrapper.mjs';

const runRateLimit = createRateLimiter({
  name: 'agent-run',
  windowMs: 60_000,
  max: parseInt(process.env.GANESH_AGENT_RATE_MAX ?? '20', 10),
});
const readRateLimit = createRateLimiter({ name: 'agent-read', windowMs: 60_000, max: 120 });

function requireMachineOrHuman(req, res, next) {
  if (verifyDashboardAccess(req).ok) {
    req.agentCaller = 'dashboard';
    next();
    return;
  }
  if (internalAuthConfigured() && verifyInternalToken(req).ok) {
    req.agentCaller = 'internal-key';
    next();
    return;
  }
  res.status(401).json({ error: 'Unauthorized: use API_INTERNAL_KEY or a dashboard session' });
}

// L6: only a human with a dashboard session can approve. The internal key cannot.
function requireHuman(req, res, next) {
  if (!verifyDashboardAccess(req).ok) {
    res.status(403).json({ error: 'Human authorization requires a dashboard session' });
    return;
  }
  next();
}

function agentOr503(res) {
  try {
    return getGaneshAgent();
  } catch (err) {
    res.status(503).json({ error: `Agent wrapper not configured: ${err instanceof Error ? err.message : err}` });
    return null;
  }
}

export function mountAgentRoutes(app) {
  app.get('/api/agent', readRateLimit, requireMachineOrHuman, (_req, res) => {
    const agent = agentOr503(res);
    if (!agent) return;
    res.json({ ok: true, ...agent.describe(), agents: agent.listAgents() });
  });

  app.post('/api/agent/run', runRateLimit, requireMachineOrHuman, async (req, res) => {
    const agent = agentOr503(res);
    if (!agent) return;
    const { input, agent: agentName, payload } = req.body ?? {};
    if (typeof input !== 'string' || !input.trim()) {
      res.status(400).json({ error: 'Body must include a non-empty "input" string' });
      return;
    }
    const run = await agent.run({ input, agent: agentName, payload, requestedBy: req.agentCaller });
    res.status(run.error ? 422 : 200).json(run);
  });

  app.get('/api/agent/runs', readRateLimit, requireMachineOrHuman, async (req, res) => {
    const agent = agentOr503(res);
    if (!agent) return;
    const limit = Math.max(1, Math.min(100, parseInt(String(req.query.limit ?? '20'), 10) || 20));
    const runs = await agent.listRuns(limit);
    res.json({
      runs: runs.map(({ id, created_at, agent: name, verdict, input, approval }) => ({
        id,
        created_at,
        agent: name,
        verdict,
        input: input.slice(0, 160),
        approval_status: approval?.status ?? null,
      })),
    });
  });

  app.get('/api/agent/runs/:id', readRateLimit, requireMachineOrHuman, async (req, res) => {
    const agent = agentOr503(res);
    if (!agent) return;
    const run = await agent.getRun(req.params.id);
    if (!run) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    res.json(run);
  });

  app.get('/api/agent/insights', readRateLimit, requireMachineOrHuman, async (_req, res) => {
    const agent = agentOr503(res);
    if (!agent) return;
    res.json(await agent.insights());
  });

  app.post('/api/agent/runs/:id/decision', readRateLimit, requireHuman, async (req, res) => {
    const agent = agentOr503(res);
    if (!agent) return;
    const { decision, note } = req.body ?? {};
    const out = await agent.decide(req.params.id, { decision, note, decidedBy: 'dashboard' });
    if (!out.ok) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json(out.run);
  });
}
