// L2 — Adaptive Routing. Deterministic rules first; optional LLM fallback.
import { AGENT_PROMPTS, ROUTER_PROMPT } from './prompts.mjs';
import { parseJsonObject } from './providers.mjs';

export const AGENTS = Object.keys(AGENT_PROMPTS);

const URL_RE = /https?:\/\/[^\s<>"')]+/gi;

const RULES = [
  {
    agent: 'NemesisBuilder',
    patterns: [/\bnemesis\b/i, /\bcompetitor/i, /\bcompetitive\b/i, /\bweakness/i, /\bteardown\b/i, /\bbeat (them|it)\b/i],
    urlBoost: true,
  },
  {
    agent: 'FeatureEvaluator',
    patterns: [/\bfeatures?\b/i, /\bevaluate\b/i, /\bprioriti[sz]e/i, /\bship or kill\b/i, /\broadmap\b/i, /\bscore\b/i],
  },
  {
    agent: 'ContentMonetization',
    patterns: [/\bcontent\b/i, /\bseo\b/i, /\bmoneti[sz]/i, /\bfunnel/i, /\boffer\b/i, /\bnewsletter/i, /\bretention\b/i, /\bblog\b/i, /\bcampaign/i, /\bcopy\b/i],
  },
];

export function extractUrls(text = '') {
  return [...new Set(String(text).match(URL_RE) ?? [])].slice(0, 3);
}

export function routeDeterministic(input, explicitAgent) {
  if (explicitAgent) {
    if (!AGENTS.includes(explicitAgent)) {
      return { ok: false, error: `Unknown agent "${explicitAgent}". Available: ${AGENTS.join(', ')}` };
    }
    return { ok: true, agent: explicitAgent, confidence: 1, method: 'explicit', alternates: [] };
  }

  const text = String(input ?? '');
  const hasUrl = extractUrls(text).length > 0;
  const scored = RULES.map((rule) => {
    let score = rule.patterns.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
    if (rule.urlBoost && hasUrl) score += 1.5;
    return { agent: rule.agent, score };
  })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) {
    return { ok: true, agent: 'GaneshCore', confidence: 0.7, method: 'default', alternates: [] };
  }

  const [top, second] = scored;
  const margin = second ? top.score - second.score : top.score;
  // Competing strategies with a thin margin get lower routing confidence.
  const confidence = Math.min(0.95, 0.6 + 0.15 * margin);
  return {
    ok: true,
    agent: top.agent,
    confidence: Number(confidence.toFixed(2)),
    method: 'rules',
    alternates: scored.slice(1).map((s) => s.agent),
  };
}

export async function route({ input, agent, provider, useLlm = false }) {
  const det = routeDeterministic(input, agent);
  if (!det.ok || det.method !== 'default' || !useLlm || !provider || provider.name === 'mock') return det;

  try {
    const res = await provider.complete({ system: ROUTER_PROMPT, user: String(input), temperature: 0, maxTokens: 200 });
    const parsed = parseJsonObject(res.text);
    if (parsed && AGENTS.includes(parsed.agent)) {
      const confidence = Math.max(0, Math.min(0.85, Number(parsed.confidence) || 0.5));
      return { ok: true, agent: parsed.agent, confidence, method: 'llm', reason: parsed.reason, alternates: [] };
    }
  } catch {
    // fall through to deterministic default
  }
  return det;
}
