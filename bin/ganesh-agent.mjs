#!/usr/bin/env node
// CLI: node bin/ganesh-agent.mjs [--agent NAME] [--json] "your request"
import 'dotenv/config';
import { GaneshAgent } from '../agent/wrapper.mjs';

const args = process.argv.slice(2);
let agentName;
let asJson = false;
const words = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--agent') agentName = args[++i];
  else if (args[i] === '--json') asJson = true;
  else words.push(args[i]);
}
const input = words.join(' ').trim();
if (!input) {
  console.error('Usage: node bin/ganesh-agent.mjs [--agent ContentMonetization|FeatureEvaluator|NemesisBuilder|GaneshCore] [--json] "request"');
  process.exit(1);
}

const agent = new GaneshAgent();
const run = await agent.run({ input, agent: agentName, requestedBy: 'cli' });

if (asJson) {
  console.log(JSON.stringify(run, null, 2));
} else {
  const g = run.governor;
  console.log(`\n${run.id}  ·  ${run.agent ?? '-'}  ·  ${run.verdict}`);
  if (run.error) console.log(`error: ${run.error}`);
  if (g.L3_uncertainty) {
    console.log(`L3 interval  ${g.L3_uncertainty.low}–${g.L3_uncertainty.high} (point ${g.L3_uncertainty.point})`);
    console.log(`L4 gate      ${g.L4_risk_gate.pass ? 'pass' : `fail: ${g.L4_risk_gate.reasons.join('; ')}`}`);
    console.log(`L5 critic    ${g.L5_recursive_critic.pass ? 'pass' : `fail: ${g.L5_recursive_critic.notes || g.L5_recursive_critic.error}`}`);
    console.log(`L6 human     ${g.L6_human_authorization.requires_human ? `required (${g.L6_human_authorization.categories.map((c) => c.label).join(', ')})` : 'not required'}`);
  }
  if (run.result?.output) console.log(`\n${run.result.output}\n`);
}
process.exit(run.error ? 2 : 0);
