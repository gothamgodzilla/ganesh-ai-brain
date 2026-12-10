// GANESH ∞ Evidence Governor — L3 Uncertainty, L4 Risk Gate, L5 Recursive Critic, L6 Human Authorization.
// L1 (agent generation) and L2 (routing) run in wrapper.mjs / router.mjs and feed in here.
import { CRITIC_PROMPT } from './prompts.mjs';
import { parseJsonObject } from './providers.mjs';
import { clerkReview, categoryLabel } from './clerk-rules.mjs';

export const VERDICTS = {
  RESEARCH_ONLY: 'RESEARCH_ONLY', // failed a gate — output is draft research, not promoted
  ADVISORY: 'ADVISORY', // passed L1–L5, no consequential actions — safe to read and use as advice
  AWAITING_HUMAN: 'AWAITING_HUMAN', // passed L1–L5 but proposes consequential actions — needs a human yes
  APPROVED: 'APPROVED', // a human approved via the dashboard; the wrapper itself still executes nothing
  REJECTED: 'REJECTED', // a human rejected
};

export const DEFAULT_THRESHOLDS = {
  minConfidence: 0.55, // L4: lower bound of the interval must clear this
  maxWidth: 0.35, // L4: interval wider than this fails regardless of the point estimate
};

const clamp01 = (n) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));

/** Normalize model output into the agent contract. Returns { ok, draft, issues }. */
export function normalizeDraft(parsed) {
  const issues = [];
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, draft: null, issues: ['Agent did not return a JSON object'] };
  }
  const draft = {
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    output: typeof parsed.output === 'string' ? parsed.output : '',
    claims: Array.isArray(parsed.claims)
      ? parsed.claims
          .filter((c) => c && typeof c.text === 'string')
          .map((c) => ({ text: c.text, evidence: Array.isArray(c.evidence) ? c.evidence.filter((e) => typeof e === 'string' && e.trim()) : [] }))
      : [],
    confidence: clamp01(Number(parsed.confidence)),
    proposed_actions: Array.isArray(parsed.proposed_actions)
      ? parsed.proposed_actions
          .filter((a) => a && (a.type || a.description))
          .map((a) => ({ type: String(a.type ?? 'action'), description: String(a.description ?? '') }))
      : [],
  };
  if (!draft.output && !draft.summary) issues.push('Empty output');
  if (!Number.isFinite(Number(parsed.confidence))) issues.push('Missing confidence');
  return { ok: issues.length === 0, draft, issues };
}

/** L3 — empirical interval from three independent signals. */
export function estimateUncertainty({ draft, routing }) {
  const claims = draft?.claims ?? [];
  const coverage = claims.length ? claims.filter((c) => c.evidence.length > 0).length / claims.length : 0;
  const signals = {
    self_confidence: clamp01(draft?.confidence ?? 0),
    evidence_coverage: Number(coverage.toFixed(2)),
    routing_confidence: clamp01(routing?.confidence ?? 0),
  };
  const values = Object.values(signals);
  const point = signals.self_confidence * 0.4 + signals.evidence_coverage * 0.4 + signals.routing_confidence * 0.2;
  const low = Math.min(...values);
  const high = Math.max(...values);
  return {
    signals,
    point: Number(point.toFixed(3)),
    low: Number(low.toFixed(3)),
    high: Number(high.toFixed(3)),
    width: Number((high - low).toFixed(3)),
  };
}

/** L4 — selective risk gate. Both width and the lower bound must pass. */
export function riskGate({ uncertainty, thresholds = DEFAULT_THRESHOLDS }) {
  const reasons = [];
  if (uncertainty.width > thresholds.maxWidth) {
    reasons.push(`Interval width ${uncertainty.width} exceeds ${thresholds.maxWidth}`);
  }
  if (uncertainty.low < thresholds.minConfidence) {
    reasons.push(`Lower bound ${uncertainty.low} is below ${thresholds.minConfidence}`);
  }
  return { pass: reasons.length === 0, reasons, thresholds };
}

/** L5 — independent critic plus a deterministic evidence check. */
export async function recursiveCritic({ draft, sources = [], criticProvider }) {
  const deterministic = draft.claims.filter((c) => c.evidence.length === 0).map((c) => c.text);
  let model = null;
  let error = null;

  if (criticProvider) {
    try {
      const user = [
        'DRAFT CLAIMS (JSON):',
        JSON.stringify(draft.claims),
        '',
        'DRAFT OUTPUT:',
        draft.output.slice(0, 6000),
        '',
        'SOURCE MATERIAL:',
        sources.length ? sources.map((s) => `[${s.url}] ${s.title}\n${s.excerpt.slice(0, 2000)}`).join('\n\n') : '(none beyond the user request)',
      ].join('\n');
      const res = await criticProvider.complete({ system: CRITIC_PROMPT, user, temperature: 0, maxTokens: 600 });
      const parsed = parseJsonObject(res.text);
      if (parsed && typeof parsed.supported === 'boolean') {
        model = {
          supported: parsed.supported,
          unsupported_claims: Array.isArray(parsed.unsupported_claims) ? parsed.unsupported_claims.map(String) : [],
          notes: String(parsed.notes ?? ''),
        };
      } else {
        error = 'Critic returned an unparseable verdict';
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  } else {
    error = 'No critic provider configured';
  }

  const unsupported = [...new Set([...deterministic, ...(model?.unsupported_claims ?? [])])];
  const pass = deterministic.length === 0 && model?.supported === true;
  return {
    pass,
    unsupported_claims: unsupported,
    notes: model?.notes ?? '',
    critic_model: criticProvider ? `${criticProvider.name}:${criticProvider.model}` : null,
    error,
  };
}

/** L6 — human authorization. Never grants execution automatically. */
export function humanAuthorization({ input, draft }) {
  const review = clerkReview({ input, proposedActions: draft?.proposed_actions ?? [] });
  return {
    requires_human: review.requiresHuman,
    categories: review.categories.map((id) => ({ id, label: categoryLabel(id) })),
    flagged: review.flagged,
    execution_privileges: 'none',
  };
}

export function decideVerdict({ l1, l4, l5, l6 }) {
  if (!l1.ok || !l4.pass || !l5.pass) return VERDICTS.RESEARCH_ONLY;
  if (l6.requires_human) return VERDICTS.AWAITING_HUMAN;
  return VERDICTS.ADVISORY;
}
