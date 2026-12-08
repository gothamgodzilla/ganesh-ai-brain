import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import app from '../index.mjs';
import { listConversions, addConversion, getSystemSnapshot, saveSystemSnapshot } from '../store.mjs';
import { isSupabaseConfigured } from '../storage/supabase-client.mjs';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '../..');
const CONSOLE_HTML = readFileSync(join(TEST_DIR, '../console-dist/index.html'), 'utf8');
const CONSOLE_ASSET = CONSOLE_HTML.match(/src="([^"]+)"/)?.[1];

const engagement = await import('../../lib/engagement-registry.cjs');

describe('Ganesh AI Brain Server & Storage Suite', () => {
  let server;
  let port;
  let baseUrl;

  before(async () => {
    await new Promise((resolve) => {
      server = http.createServer(app).listen(0, '127.0.0.1', () => {
        port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  describe('Health and Routes', () => {
    test('GET /api/healthz returns 200 with service and routes info', async () => {
      const res = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.ok, true);
      assert.equal(json.service, 'ganesh-ai-brain');
      assert.equal(json.routes, 'brain-server-express');
      assert.ok(json.build);
    });

    test('GET /api/health returns 200 with ok:true and endpoint statuses', async () => {
      const res = await fetch(`${baseUrl}/api/health`, {
        headers: { Accept: 'application/json' },
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.ok, true);
      assert.equal(json.service, 'ganesh-ai-brain');
      assert.equal(typeof json.stripe, 'boolean');
      assert.equal(typeof json.webhook, 'boolean');
      assert.equal(typeof json.sync, 'boolean');
    });

    test('login form with Origin null does not 500', async () => {
      const res = await fetch(`${baseUrl}/api/brain/auth`, {
        method: 'POST',
        headers: {
          Origin: 'null',
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'text/html',
        },
        body: 'token=wrong',
        redirect: 'manual',
      });
      assert.notEqual(res.status, 500);
      assert.ok(res.status === 200 || res.status === 401 || res.status === 503);
    });

    test('GET /api/dashboard returns 401 or 503 without valid dashboard auth', async () => {
      const res = await fetch(`${baseUrl}/api/dashboard`, {
        headers: { Accept: 'application/json' },
      });
      assert.ok(res.status === 401 || res.status === 503);
      const json = await res.json();
      assert.ok(json.error);
    });

    test('GET / serves the drone intelligence homepage', async () => {
      const res = await fetch(`${baseUrl}/`, { headers: { Accept: 'text/html' } });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
      const html = await res.text();
      assert.match(html, /Coexist · Ganesh \+ Logix · Drone Intelligence/);
      assert.match(html, /Drone Intelligence/);
      assert.doesNotMatch(html, /Monitoring Core/);
      assert.doesNotMatch(html, /Investor & Partner Deck/);
    });

    test('pitch deck stays on /pitch, /deck, /platform, and /showcase', async () => {
      for (const path of ['/pitch', '/deck', '/platform', '/showcase']) {
        const res = await fetch(`${baseUrl}${path}`, { headers: { Accept: 'text/html' } });
        assert.equal(res.status, 200, path);
        const html = await res.text();
        assert.match(html, /Investor & Partner Deck/, path);
        assert.doesNotMatch(html, /Drone Intelligence/, path);
      }
    });

    test('GET /brain and client subpaths stay on the console gate, not the homepage', async () => {
      for (const path of ['/brain', '/brain/', '/brain/fleets', '/api/brain']) {
        const res = await fetch(`${baseUrl}${path}`, { headers: { Accept: 'text/html' } });
        assert.ok(res.status === 200 || res.status === 503, `${path} status ${res.status}`);
        const html = await res.text();
        assert.doesNotMatch(html, /Drone Intelligence/, path);
        assert.doesNotMatch(html, /Investor & Partner Deck/, path);
        assert.match(html, /Brain dashboard|Dashboard not locked|Monitoring Core/, path);
      }
    });

    test('console assets are served from /brain-static', async () => {
      assert.ok(CONSOLE_ASSET, 'built console index.html should reference an asset');
      assert.match(CONSOLE_ASSET, /^\/brain-static\//);
      const res = await fetch(`${baseUrl}${CONSOLE_ASSET}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /javascript/);
      const body = await res.text();
      assert.match(body, /\/api\/dashboard/);
    });

    test('existing API routes still respond', async () => {
      const healthz = await fetch(`${baseUrl}/api/healthz`);
      assert.equal(healthz.status, 200);
      const engagement = await fetch(`${baseUrl}/api/engagement/stats`);
      assert.equal(engagement.status, 200);
      const pitch = await fetch(`${baseUrl}/api/v1/pitch/stats`);
      assert.notEqual(pitch.status, 404);
      const pitchAlias = await fetch(`${baseUrl}/api/pitch/stats`);
      assert.notEqual(pitchAlias.status, 404);
      const preview = await fetch(`${baseUrl}/api/v1/track/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'not a slug' }),
      });
      assert.equal(preview.status, 400);
      for (const path of [
        '/api/v1/stripe/webhook',
        '/api/stripe/webhook',
        '/api/v1/resend/webhook',
        '/api/resend/webhook',
      ]) {
        const res = await fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.notEqual(res.status, 404, path);
      }
    });

    test('authorized /brain serves the monitoring console and its API', async () => {
      const script = `
        process.env.DASHBOARD_VIEW_TOKEN = 'route-test-token';
        process.env.VERCEL = '1';
        const { default: app } = await import('./brain-server/index.mjs');
        const http = await import('node:http');
        const { readFileSync } = await import('node:fs');
        const server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const port = server.address().port;
        const headers = { Authorization: 'Bearer route-test-token', Accept: 'text/html' };
        const failures = [];
        for (const path of ['/brain', '/brain/', '/brain/fleets']) {
          const res = await fetch('http://127.0.0.1:' + port + path, { headers });
          const text = await res.text();
          if (res.status !== 200 || !text.includes('Monitoring Core') || !text.includes('/brain-static/')) {
            failures.push(path + ' ' + res.status + ' ' + text.slice(0, 180));
          }
        }
        const dash = await fetch('http://127.0.0.1:' + port + '/api/dashboard', {
          headers: { Authorization: 'Bearer route-test-token', Accept: 'application/json' },
        });
        if (dash.status !== 200) failures.push('dashboard ' + dash.status);
        const login = await fetch('http://127.0.0.1:' + port + '/api/brain/auth', {
          method: 'POST',
          redirect: 'manual',
          headers: {
            Origin: 'null',
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'text/html',
          },
          body: 'token=route-test-token',
        });
        if (login.status !== 303) failures.push('login origin null ' + login.status);
        const loc = login.headers.get('location') || '';
        if (!loc.endsWith('/brain')) failures.push('login location ' + loc);
        const home = await fetch('http://127.0.0.1:' + port + '/');
        const homeText = await home.text();
        if (!homeText.includes('Drone Intelligence')) failures.push('home missing drone page');
        const shell = readFileSync('./brain-server/console-dist/index.html', 'utf8');
        const asset = shell.match(/src="([^"]+)"/)?.[1];
        const assetRes = await fetch('http://127.0.0.1:' + port + asset);
        if (assetRes.status !== 200) failures.push('asset ' + asset + ' ' + assetRes.status);
        server.close();
        if (failures.length) {
          console.error(failures.join('\\n'));
          process.exit(1);
        }
      `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
        cwd: REPO_ROOT,
        env: { ...process.env, DASHBOARD_VIEW_TOKEN: 'route-test-token', VERCEL: '1' },
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      const exitCode = await new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', resolve);
      });
      assert.equal(exitCode, 0, stderr);
    });
  });

  describe('Storage Layer', () => {
    test('isSupabaseConfigured returns boolean based on env', () => {
      assert.equal(typeof isSupabaseConfigured(), 'boolean');
    });

    test('conversions store deduplicates/idempotently handles events by id', async () => {
      const testEventId = `test-conv-${Date.now()}`;
      const conv = {
        id: testEventId,
        amount: 49900,
        currency: 'usd',
        status: 'complete',
        customerEmail: 'vip@example.com',
        businessId: 'test-biz-1',
        tier: 'cohort',
        createdAt: new Date().toISOString(),
        source: 'test',
      };

      await addConversion(conv);
      await addConversion(conv); // Duplicate add

      const list = await listConversions();
      const matches = list.filter((c) => c.id === testEventId);
      assert.equal(matches.length, 1, 'Should have exactly 1 conversion entry for event id');
      assert.equal(matches[0].amount, 49900);
      assert.equal(matches[0].customerEmail, 'vip@example.com');
    });

    test('system snapshot store saves and retrieves data', async () => {
      const testSnapshot = {
        updatedAt: new Date().toISOString(),
        contacted: 42,
        previewSlugs: 10,
        previewBase: 'https://preview.ceo.slay.llc',
      };

      await saveSystemSnapshot(testSnapshot);
      const retrieved = await getSystemSnapshot();
      assert.ok(retrieved);
      assert.equal(retrieved.contacted, 42);
      assert.equal(retrieved.previewSlugs, 10);
    });
  });

  describe('Engagement Registry and Missing contacted-registry.cjs Graceful Fallback', () => {
    test('engagement registry exports are intact and functional without crashing', () => {
      const stats = engagement.getEngagementStats();
      assert.ok(stats);
      assert.equal(typeof stats.sent, 'number');
      assert.equal(typeof stats.uniqueOpens, 'number');
      assert.equal(typeof stats.uniqueClicks, 'number');

      const top = engagement.getTopEngaged(5);
      assert.ok(Array.isArray(top));
    });

    test('recordPreviewVisit and recordEmailEvent execute cleanly', () => {
      const testSlug = `test-slug-${Date.now()}`;
      assert.doesNotThrow(() => {
        engagement.recordPreviewVisit({
          slug: testSlug,
          path: '/preview',
          referrer: 'https://google.com',
          utm: 'utm_source=test',
        });
      });

      assert.doesNotThrow(() => {
        engagement.recordEmailEvent({
          type: 'email.opened',
          resendId: `resend-${Date.now()}`,
          recipient: 'test@example.com',
          slug: testSlug,
          timestamp: new Date().toISOString(),
        });
      });
    });
  });
});
