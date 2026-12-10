// GaneshAgent — the agent wrapper around the Ganesh Second Brain.
//
// One run = Main state flow (listening → understanding → routing → acting → verifying → responding)
// with the six-layer Evidence Governor applied:
//   L1 Liquid Neural Core      → sub-agent generation (structured contract)
//   L2 Adaptive Routing        → deterministic rules, optional LLM fallback
//   L3 Uncertainty Estimation  → interval from self-confidence, evidence coverage, routing confidence
//   L4 Selective Risk Gate     → interval width AND lower bound must pass
//   L5 Recursive Critic        → independent critic + deterministic evidence check, bounded revisions
//   L6 Human Authorization     → Clerk rules; no automatic execution privileges, ever
import { randomUUID } from 'node:crypto';
import { buildAgentSystemPrompt, AGENT_PROMPTS } from './prompts.mjs';
import { createProvider, createCriticProvider, parseJsonObject } from './providers.mjs';
import { route, extractUrls, AGENTS } from './router.mjs';
import {
  normalizeDraft,
  estimateUncertainty,
  riskGate,
  recursiveCritic,
  humanAuthorization,
  decideVerdict,
  DEFAULT_THRESHOLDS,
  VERDICTS,
} from './governor.mjs';
import { safeFetchPage } from './safe-fetch.mjs';
import { createDefaultStore } from './run-store.mjs';

const MAX_INPUT_CHARS = 20_000;

function envNumber(env, key, fallback) {
  const n = Number(env[key]);
  return Number.isFinite(n) && env[key] !== undefined && env[key] !== '' ? n : fallback;
}

export class GaneshAgent {
  constructor(options = {}) {
    const env = options.env ?? process.env;
    this.provider = options.provider ?? createProvider({}, env);
    this.criticProvider = options.criticProvider ?? createCriticProvider(this.provider, env);
    this.store = options.store ?? createDefaultStore();
    this.fetchPage = options.fetchPage ?? safeFetchPage;
    this.config = {
      maxRevisions: Math.max(0, Math.min(3, envNumber(env, 'GANESH_MAX_REVISIONS', 1))),
      fetchUrls: env.GANESH_FETCH_URLS !== '0',
      routerLlm: env.GANESH_ROUTER_LLM === '1',
      thresholds: {
        minConfidence: envNumber(env, 'GANESH_MIN_CONFIDENCE', DEFAULT_THRESHOLDS.minConfidence),
        maxWidth: envNumber(env, 'GANESH_MAX_INTERVAL_WIDTH', DEFAULT_THRESHOLDS.maxWidth),
      },
      ...options.config,
    };
  }

  listAgents() {
    return AGENTS.map((name) => ({ name, description: AGENT_PROMPTS[name].split('\n')[0] }));
  }

  describe() {
    return {
      provider: `${this.provider.name}:${this.provider.model}`,
      critic: `${this.criticProvider.name}:${this.criticProvider.model}`,
      store: this.store.kind,
      config: this.config,
      agents: AGENTS,
    };
  }

  async #generate(agent, input, payload, sources, revisionNotes) {
    const user = [
      `REQUEST:\n${input}`,
      payload ? `\n\nPAYLOAD:\n${JSON.stringify(payload).slice(0, 8000)}` : '',
      sources.length
        ? `\n\nSOURCE MATERIAL (cite these URLs as evidence):\n${sources.map((s) => `[${s.url}] ${s.title}\n${s.excerpt}`).join('\n\n')}`
        : '',
      revisionNotes ? `\n\nCRITIC FEEDBACK — REVISE:\n${revisionNotes}` : '',
    ].join('');
    const res = await this.provider.complete({ system: buildAgentSystemPrompt(agent), user });
    return { parsed: parseJsonObject(res.text), raw: res.text, usage: res.usage };
  }

  /**
   * Run one governed agent cycle.
   * @param {{ input: string, agent?: string, payload?: unknown, requestedBy?: string }} req
   */
  async run(req) {
    const started = Date.now();
    const trace = [];
    const mark = (state, detail = {}) => trace.push({ state, t_ms: Date.now() - started, ...detail });
    const input = String(req?.input ?? '').slice(0, MAX_INPUT_CHARS).trim();

    const run = {
      id: `run_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
      created_at: new Date().toISOString(),
      requested_by: req?.requestedBy ?? 'api',
      input,
      agent: null,
      verdict: VERDICTS.RESEARCH_ONLY,
      result: null,
      governor: {},
      approval: null,
      trace,
      learning: null,
      error: null,
    };

    try {
      mark('listening');
      if (!input) throw new Error('input is required');

      mark('understanding');
      const l2 = await route({ input, agent: req?.agent, provider: this.provider, useLlm: this.config.routerLlm });
      if (!l2.ok) throw new Error(l2.error);
      run.agent = l2.agent;
      run.governor.L2_adaptive_routing = l2;

      mark('routing', { agent: l2.agent });
      const sources = [];
      if (this.config.fetchUrls) {
        for (const url of extractUrls(input)) {
          try {
            sources.push(await this.fetchPage(url));
          } catch (err) {
            sources.push({ url, title: '', excerpt: '', error: err instanceof Error ? err.message : String(err) });
          }
        }
      }
      const usableSources = sources.filter((s) => !s.error && s.excerpt);

      mark('acting', { agent: l2.agent });
      let revisionNotes = '';
      let attempts = 0;
      let l1;
      let l3;
      let l4;
      let l5;
      const usage = [];
      for (;;) {
        attempts += 1;
        const gen = await this.#generate(l2.agent, input, req?.payload, usableSources, revisionNotes);
        if (gen.usage) usage.push(gen.usage);
        l1 = normalizeDraft(gen.parsed);
        if (!l1.ok && !l1.draft) l1.raw_excerpt = String(gen.raw).slice(0, 500);

        mark('verifying', { attempt: attempts });
        l3 = estimateUncertainty({ draft: l1.draft, routing: l2 });
        l4 = riskGate({ uncertainty: l3, thresholds: this.config.thresholds });
        l5 = l1.draft
          ? await recursiveCritic({ draft: l1.draft, sources: usableSources, criticProvider: this.criticProvider })
          : { pass: false, unsupported_claims: [], notes: 'No draft to review', error: null };

        const retryable = l1.draft && !l5.pass && !l5.error;
        if (!retryable || attempts > this.config.maxRevisions) break;
        revisionNotes = `${l5.notes}\nUnsupported claims: ${l5.unsupported_claims.join(' | ')}`;
        mark('acting', { agent: l2.agent, revision: attempts });
      }

      const l6 = humanAuthorization({ input, draft: l1.draft });
      run.governor.L1_core = { ok: l1.ok, issues: l1.issues, attempts, raw_excerpt: l1.raw_excerpt };
      run.governor.L3_uncertainty = l3;
      run.governor.L4_risk_gate = l4;
      run.governor.L5_recursive_critic = l5;
      run.governor.L6_human_authorization = l6;
      run.governor.sources = sources.map(({ url, title, error }) => ({ url, title, error }));
      run.verdict = decideVerdict({ l1, l4, l5, l6 });
      run.result = l1.draft;
      run.approval = l6.requires_human && run.verdict === VERDICTS.AWAITING_HUMAN
        ? { status: 'pending', categories: l6.categories, requested_at: new Date().toISOString() }
        : null;

      mark('responding', { verdict: run.verdict });
      run.learning = {
        latency_ms: Date.now() - started,
        agent: l2.agent,
        verdict: run.verdict,
        revisions: attempts - 1,
        point_confidence: l3.point,
        gates_failed: [!l1.ok && 'L1', !l4.pass && 'L4', !l5.pass && 'L5'].filter(Boolean),
        usage,
      };
    } catch (err) {
      run.error = err instanceof Error ? err.message : String(err);
      run.verdict = VERDICTS.RESEARCH_ONLY;
      mark('error', { error: run.error });
    }

    await this.store.save(run).catch((err) => {
      run.persist_error = err instanceof Error ? err.message : String(err);
    });
    return run;
  }

  /** Human decision on an AWAITING_HUMAN run. Records the decision; executes nothing. */
  async decide(runId, { decision, note = '', decidedBy = 'dashboard' }) {
    const run = await this.store.get(runId);
    if (!run) return { ok: false, status: 404, error: 'Run not found' };
    if (run.verdict !== VERDICTS.AWAITING_HUMAN || run.approval?.status !== 'pending') {
      return { ok: false, status: 409, error: `Run is ${run.verdict}; only AWAITING_HUMAN runs can be decided` };
    }
    if (decision !== 'approve' && decision !== 'reject') {
      return { ok: false, status: 400, error: 'decision must be "approve" or "reject"' };
    }
    run.verdict = decision === 'approve' ? VERDICTS.APPROVED : VERDICTS.REJECTED;
    run.approval = {
      ...run.approval,
      status: decision === 'approve' ? 'approved' : 'rejected',
      decided_by: decidedBy,
      decided_at: new Date().toISOString(),
      note: String(note).slice(0, 1000),
      execution: 'not performed by the wrapper — hand the approved proposal to an executor',
    };
    await this.store.save(run);
    return { ok: true, run };
  }

  async getRun(id) {
    return this.store.get(id);
  }

  async listRuns(limit = 20) {
    return this.store.list(limit);
  }

  /** Recursive-improvement feed: per-agent pass rates and latency. */
  async insights(limit = 200) {
    const runs = await this.store.list(limit);
    const byAgent = {};
    for (const run of runs) {
      const key = run.agent ?? 'unrouted';
      const a = (byAgent[key] ??= { runs: 0, advisory_or_better: 0, research_only: 0, awaiting_human: 0, avg_latency_ms: 0, avg_confidence: 0, gates_failed: {} });
      a.runs += 1;
      if ([VERDICTS.ADVISORY, VERDICTS.APPROVED].includes(run.verdict)) a.advisory_or_better += 1;
      if (run.verdict === VERDICTS.RESEARCH_ONLY) a.research_only += 1;
      if (run.verdict === VERDICTS.AWAITING_HUMAN) a.awaiting_human += 1;
      a.avg_latency_ms += run.learning?.latency_ms ?? 0;
      a.avg_confidence += run.learning?.point_confidence ?? 0;
      for (const g of run.learning?.gates_failed ?? []) a.gates_failed[g] = (a.gates_failed[g] ?? 0) + 1;
    }
    for (const a of Object.values(byAgent)) {
      a.avg_latency_ms = Math.round(a.avg_latency_ms / a.runs);
      a.avg_confidence = Number((a.avg_confidence / a.runs).toFixed(3));
      a.pass_rate = Number((a.advisory_or_better / a.runs).toFixed(3));
    }
    return { sampled_runs: runs.length, by_agent: byAgent };
  }
}

let singleton;
export function getGaneshAgent() {
  singleton ??= new GaneshAgent();
  return singleton;
}

export { VERDICTS, AGENTS };
