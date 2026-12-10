import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'mcp', 'ganesh-mcp-server.mjs');

test('MCP server exposes governed tools and no approve tool', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: {
      ...process.env,
      GANESH_LLM_PROVIDER: 'mock',
      GANESH_MCP_MODE: 'local',
      GANESH_FETCH_URLS: '0',
      GANESH_AGENT_RUNS_DIR: mkdtempSync(join(tmpdir(), 'ganesh-mcp-')),
      SUPABASE_URL: '',
    },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['ganesh_get_run', 'ganesh_insights', 'ganesh_list_agents', 'ganesh_spawn_subagent']);

    const res = await client.callTool({ name: 'ganesh_spawn_subagent', arguments: { input: 'Evaluate 3 features for Mangasm' } });
    const body = JSON.parse(res.content[0].text);
    assert.equal(body.agent, 'FeatureEvaluator');
    assert.equal(body.verdict, 'ADVISORY');

    const got = JSON.parse((await client.callTool({ name: 'ganesh_get_run', arguments: { id: body.id } })).content[0].text);
    assert.equal(got.id, body.id);
  } finally {
    await client.close();
  }
});
