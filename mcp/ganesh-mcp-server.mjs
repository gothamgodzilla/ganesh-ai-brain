#!/usr/bin/env node
// Ganesh MCP server (stdio). Exposes the governed agent wrapper to Claude Code, Cursor, etc.
//
// Modes:
//   local  (default) → runs agents in-process with this machine's GANESH_LLM_* env
//   remote           → GANESH_MCP_MODE=remote, calls GANESH_AI_BRAIN_URL/api/agent/* with API_INTERNAL_KEY
//
// There is deliberately NO approve tool: L6 human authorization only happens in the dashboard.
import 'dotenv/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const MODE = (process.env.GANESH_MCP_MODE ?? 'local').toLowerCase();

async function makeBackend() {
  if (MODE === 'remote') {
    const base = process.env.GANESH_AI_BRAIN_URL?.replace(/\/$/, '');
    const key = process.env.API_INTERNAL_KEY;
    if (!base || !key) throw new Error('Remote mode needs GANESH_AI_BRAIN_URL and API_INTERNAL_KEY');
    const call = async (path, init = {}) => {
      const res = await fetch(`${base}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
      });
      const json = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok && res.status !== 422) throw new Error(json.error ?? `HTTP ${res.status}`);
      return json;
    };
    return {
      listAgents: async () => (await call('/api/agent')).agents,
      run: (args) => call('/api/agent/run', { method: 'POST', body: JSON.stringify(args) }),
      getRun: (id) => call(`/api/agent/runs/${encodeURIComponent(id)}`),
      insights: () => call('/api/agent/insights'),
    };
  }
  const { getGaneshAgent } = await import('../agent/wrapper.mjs');
  const agent = getGaneshAgent();
  return {
    listAgents: async () => agent.listAgents(),
    run: (args) => agent.run({ ...args, requestedBy: 'mcp' }),
    getRun: (id) => agent.getRun(id),
    insights: () => agent.insights(),
  };
}

const asText = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

const backend = await makeBackend();
const server = new McpServer({ name: process.env.MCP_SERVER_NAME ?? 'ganesh-brain', version: '2.1.0' });

server.registerTool(
  'ganesh_list_agents',
  { description: 'List Ganesh sub-agents available behind the Evidence Governor.', inputSchema: {} },
  async () => asText(await backend.listAgents())
);

server.registerTool(
  'ganesh_spawn_subagent',
  {
    description:
      'Run one governed Ganesh agent cycle (L1–L6). Returns the draft, verdict (ADVISORY | AWAITING_HUMAN | RESEARCH_ONLY) and the full governor report. Never executes actions.',
    inputSchema: {
      input: z.string().min(1).describe('The request in natural language. Include URLs for Nemesis analysis.'),
      agent: z
        .enum(['ContentMonetization', 'FeatureEvaluator', 'NemesisBuilder', 'GaneshCore'])
        .optional()
        .describe('Force a specific agent; omit to let L2 routing choose.'),
      payload: z.record(z.string(), z.unknown()).optional().describe('Structured data, e.g. { features: [...] }'),
    },
  },
  async ({ input, agent, payload }) => {
    const run = await backend.run({ input, agent, payload });
    return asText({
      id: run.id,
      agent: run.agent,
      verdict: run.verdict,
      summary: run.result?.summary,
      output: run.result?.output,
      approval: run.approval,
      governor: run.governor,
      error: run.error,
    });
  }
);

server.registerTool(
  'ganesh_get_run',
  { description: 'Fetch a previous Ganesh run by id, including trace and approval status.', inputSchema: { id: z.string() } },
  async ({ id }) => asText((await backend.getRun(id)) ?? { error: 'Run not found' })
);

server.registerTool(
  'ganesh_insights',
  { description: 'Recursive-improvement stats: per-agent pass rate, latency, and which gates fail most.', inputSchema: {} },
  async () => asText(await backend.insights())
);

await server.connect(new StdioServerTransport());
