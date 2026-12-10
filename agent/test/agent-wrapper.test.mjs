import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { GaneshAgent, VERDICTS } from '../wrapper.mjs';
import { createMemoryStore } from '../run-store.mjs';
import { routeDeterministic } from '../router.mjs';
import { parseJsonObject, createProvider } from '../providers.mjs';
import { classifyText } from '../clerk-rules.mjs';
import { safeFetchPage } from '../safe-fetch.mjs';

// Scripted provider: agentFn(attempt, system, user) → object; criticFn(user) → object
function scripted({ agent, critic }) {
  let attempt = 0;
  return {
    name: 'scripted',
    model: 'test',
    calls: [],
    async complete({ system, user }) {
      this.calls.push(system.split('\n')[0]);
      if (system.startsWith('You are the Recursive Critic')) return { text: JSON.stringify(critic(user)), usage: null };
      attempt += 1;
      return { text: '```json\n' + JSON.stringify(agent(attempt, system, user)) + '\n```', usage: { total_tokens: 10 } };
    },
  };
}

const goodDraft = (extra = {}) => ({
  summary: 'ok',
  output: '## Result',
  claims: [{ text: 'Claim A', evidence: ['input: excerpt'] }],
  confidence: 0.85,
  proposed_actions: [],
  ...extra,
});
const approveAll = () => ({ supported: true, unsupported_claims: [], notes: '' });
const make = (provider, config = {}) =>
  new GaneshAgent({ provider, criticProvider: provider, store: createMemoryStore(), fetchPage: async () => { throw new Error('offline'); }, config });

describe('L2 adaptive routing', () => {
  test('routes by intent deterministically', () => {
    assert.equal(routeDeterministic('Evaluate 3 features for the roadmap').agent, 'FeatureEvaluator');
    assert.equal(routeDeterministic('SEO content funnel for Mangasm').agent, 'ContentMonetization');
    assert.equal(routeDeterministic('Build a nemesis of https://example.com').agent, 'NemesisBuilder');
    assert.equal(routeDeterministic('What is a liquid neural network?').agent, 'GaneshCore');
  });
  test('explicit agent wins; unknown agent is rejected', () => {
    assert.equal(routeDeterministic('anything', 'NemesisBuilder').confidence, 1);
    assert.equal(routeDeterministic('anything', 'Nope').ok, false);
  });
  test('competing strategies lower routing confidence', () => {
    const r = routeDeterministic('evaluate features for our content campaign');
    assert.ok(r.confidence < 0.75);
    assert.ok(r.alternates.length >= 1);
  });
});

describe('Evidence Governor', () => {
  test('clean draft with no consequential actions → ADVISORY', async () => {
    const p = scripted({ agent: () => goodDraft(), critic: approveAll });
    const run = await make(p).run({ input: 'Evaluate features: a, b, c' });
    assert.equal(run.verdict, VERDICTS.ADVISORY);
    assert.equal(run.governor.L6_human_authorization.execution_privileges, 'none');
    assert.deepEqual(run.trace.map((t) => t.state).slice(0, 3), ['listening', 'understanding', 'routing']);
    assert.equal(run.trace.at(-1).state, 'responding');
  });

  test('L4: wide interval fails even with high self-confidence', async () => {
    const p = scripted({ agent: () => goodDraft({ confidence: 0.99, claims: [{ text: 'x', evidence: ['e'] }] }), critic: approveAll });
    const agent = make(p, { thresholds: { minConfidence: 0.55, maxWidth: 0.1 } });
    const run = await agent.run({ input: 'what is ganesh' }); // routing 0.7 vs self 0.99 → width 0.3
    assert.equal(run.governor.L4_risk_gate.pass, false);
    assert.match(run.governor.L4_risk_gate.reasons[0], /width/);
    assert.equal(run.verdict, VERDICTS.RESEARCH_ONLY);
  });

  test('L5: critic rejection triggers a bounded revision that can recover', async () => {
    const p = scripted({
      agent: (attempt) => (attempt === 1 ? goodDraft({ claims: [{ text: 'Unbacked', evidence: [] }] }) : goodDraft()),
      critic: (user) => (/"evidence":\[\]/.test(user) ? { supported: false, unsupported_claims: ['Unbacked'], notes: 'cite it' } : approveAll()),
    });
    const run = await make(p).run({ input: 'Evaluate features: a, b' });
    assert.equal(run.governor.L1_core.attempts, 2);
    assert.equal(run.verdict, VERDICTS.ADVISORY);
    assert.equal(run.learning.revisions, 1);
  });

  test('L5: persistent unsupported claims stay RESEARCH_ONLY', async () => {
    const p = scripted({ agent: () => goodDraft({ claims: [{ text: 'Unbacked', evidence: [] }] }), critic: approveAll });
    const run = await make(p, { maxRevisions: 1 }).run({ input: 'Evaluate features: a' });
    assert.equal(run.governor.L5_recursive_critic.pass, false, 'deterministic check overrides a lenient critic');
    assert.equal(run.verdict, VERDICTS.RESEARCH_ONLY);
  });

  test('L1: non-JSON model output is contained', async () => {
    const p = { name: 's', model: 't', async complete() { return { text: 'I refuse to use JSON', usage: null }; } };
    const run = await make(p).run({ input: 'hello' });
    assert.equal(run.governor.L1_core.ok, false);
    assert.equal(run.verdict, VERDICTS.RESEARCH_ONLY);
  });

  test('L6: consequential proposals require a human; model cannot downgrade', async () => {
    const p = scripted({
      agent: () => goodDraft({ proposed_actions: [{ type: 'payment', description: 'Spend $500 on ads' }] }),
      critic: approveAll,
    });
    const agent = make(p);
    const run = await agent.run({ input: 'Plan a content campaign' });
    assert.equal(run.verdict, VERDICTS.AWAITING_HUMAN);
    assert.equal(run.approval.status, 'pending');
    assert.ok(run.governor.L6_human_authorization.categories.some((c) => c.id === 'spend_money'));

    const decided = await agent.decide(run.id, { decision: 'approve', note: 'ok' });
    assert.equal(decided.run.verdict, VERDICTS.APPROVED);
    assert.match(decided.run.approval.execution, /not performed/);
    const again = await agent.decide(run.id, { decision: 'approve' });
    assert.equal(again.status, 409);
  });

  test('advisory runs cannot be "approved"', async () => {
    const p = scripted({ agent: () => goodDraft(), critic: approveAll });
    const agent = make(p);
    const run = await agent.run({ input: 'Evaluate features' });
    assert.equal((await agent.decide(run.id, { decision: 'approve' })).status, 409);
  });

  test('provider failure becomes a contained error run', async () => {
    const p = { name: 's', model: 't', async complete() { throw new Error('LLM HTTP 500'); } };
    const run = await make(p).run({ input: 'hello' });
    assert.match(run.error, /500/);
    assert.equal(run.verdict, VERDICTS.RESEARCH_ONLY);
  });

  test('insights aggregate per agent', async () => {
    const p = scripted({ agent: () => goodDraft(), critic: approveAll });
    const agent = make(p);
    await agent.run({ input: 'Evaluate features' });
    await agent.run({ input: 'Evaluate more features' });
    const out = await agent.insights();
    assert.equal(out.by_agent.FeatureEvaluator.runs, 2);
    assert.equal(out.by_agent.FeatureEvaluator.pass_rate, 1);
  });
});

describe('Clerk rules', () => {
  test('flags each Clerk category', () => {
    assert.deepEqual(classifyText('swap tokens in the wallet'), ['trade_or_wallet']);
    assert.ok(classifyText('rotate the master auth key').includes('master_auth_key'));
    assert.ok(classifyText('publish the landing page').includes('publish'));
    assert.ok(classifyText('lower the 16+ gate').includes('age_gate'));
    assert.ok(classifyText('delete old users').includes('removal'));
    assert.deepEqual(classifyText('draft an SEO outline'), []);
  });
});

describe('providers & safety utilities', () => {
  test('parseJsonObject handles fences and chatter', () => {
    assert.deepEqual(parseJsonObject('sure!\n```json\n{"a":{"b":"}"}}\n```'), { a: { b: '}' } });
    assert.equal(parseJsonObject('no json'), null);
  });
  test('real providers require a model and key', () => {
    assert.throws(() => createProvider({}, { GANESH_LLM_PROVIDER: 'openai' }), /GANESH_LLM_MODEL/);
    assert.throws(() => createProvider({}, { GANESH_LLM_PROVIDER: 'anthropic', GANESH_LLM_MODEL: 'm' }), /ANTHROPIC_API_KEY/);
    assert.equal(createProvider({}, {}).name, 'mock');
  });
  test('safe fetch refuses http and private targets', async () => {
    await assert.rejects(safeFetchPage('http://example.com'), /https/);
    await assert.rejects(safeFetchPage('https://127.0.0.1/'), /private/);
    await assert.rejects(safeFetchPage('https://169.254.169.254/latest/meta-data'), /private/);
  });
});
