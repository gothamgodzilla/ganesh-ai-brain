import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Env must be set before the server modules load.
process.env.GANESH_LLM_PROVIDER = 'mock';
process.env.GANESH_FETCH_URLS = '0';
process.env.GANESH_AGENT_RUNS_DIR = mkdtempSync(join(tmpdir(), 'ganesh-runs-'));
process.env.API_INTERNAL_KEY = 'internal-key-for-tests-0123456789abcdef';
process.env.DASHBOARD_VIEW_TOKEN = 'dashboard-token-for-tests-0123456789abcdef';
delete process.env.SUPABASE_URL;

const { default: app } = await import('../../brain-server/index.mjs');

const machine = { authorization: `Bearer ${process.env.API_INTERNAL_KEY}`, 'content-type': 'application/json' };
const human = { authorization: `Bearer ${process.env.DASHBOARD_VIEW_TOKEN}`, 'content-type': 'application/json' };

describe('Agent HTTP routes', () => {
  let server;
  let base;
  before(async () => {
    await new Promise((resolve) => {
      server = http.createServer(app).listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  test('rejects anonymous callers', async () => {
    const res = await fetch(`${base}/api/agent/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"input":"hi"}' });
    assert.equal(res.status, 401);
  });

  test('status lists agents', async () => {
    const res = await fetch(`${base}/api/agent`, { headers: machine });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.provider, 'mock:ganesh-mock-1');
    assert.ok(json.agents.some((a) => a.name === 'NemesisBuilder'));
  });

  test('validates body', async () => {
    const res = await fetch(`${base}/api/agent/run`, { method: 'POST', headers: machine, body: '{}' });
    assert.equal(res.status, 400);
  });

  test('machine runs; only a human can approve', async () => {
    const res = await fetch(`${base}/api/agent/run`, {
      method: 'POST',
      headers: machine,
      body: JSON.stringify({ input: 'Write a content plan and publish it to the blog' }),
    });
    assert.equal(res.status, 200);
    const run = await res.json();
    assert.equal(run.agent, 'ContentMonetization');
    assert.equal(run.verdict, 'AWAITING_HUMAN');

    const machineTry = await fetch(`${base}/api/agent/runs/${run.id}/decision`, {
      method: 'POST',
      headers: machine,
      body: '{"decision":"approve"}',
    });
    assert.equal(machineTry.status, 403);

    const humanTry = await fetch(`${base}/api/agent/runs/${run.id}/decision`, {
      method: 'POST',
      headers: human,
      body: '{"decision":"approve","note":"go"}',
    });
    assert.equal(humanTry.status, 200);
    assert.equal((await humanTry.json()).verdict, 'APPROVED');

    const fetched = await (await fetch(`${base}/api/agent/runs/${run.id}`, { headers: machine })).json();
    assert.equal(fetched.approval.status, 'approved');

    const list = await (await fetch(`${base}/api/agent/runs?limit=5`, { headers: machine })).json();
    assert.ok(list.runs.some((r) => r.id === run.id));

    const insights = await (await fetch(`${base}/api/agent/insights`, { headers: human })).json();
    assert.ok(insights.by_agent.ContentMonetization.runs >= 1);
  });

  test('unknown run id → 404, path traversal rejected', async () => {
    assert.equal((await fetch(`${base}/api/agent/runs/run_doesnotexist`, { headers: machine })).status, 404);
    assert.equal((await fetch(`${base}/api/agent/runs/..%2F..%2Fpackage`, { headers: machine })).status, 404);
  });
});
