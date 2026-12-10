// Persistence for agent runs: Supabase (brain_agent_runs) when configured, else local JSON files.
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { getSupabaseClient, isSupabaseConfigured } from '../brain-server/storage/supabase-client.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAFE_ID = /^run_[a-z0-9_-]{6,64}$/i;

function defaultDir() {
  if (process.env.GANESH_AGENT_RUNS_DIR) return process.env.GANESH_AGENT_RUNS_DIR;
  // Vercel functions have a read-only filesystem except /tmp.
  return process.env.VERCEL ? join(tmpdir(), 'ganesh-agent-runs') : join(ROOT, 'data', 'agent-runs');
}

export function createMemoryStore() {
  const runs = new Map();
  return {
    kind: 'memory',
    async save(run) {
      runs.set(run.id, structuredClone(run));
      return run;
    },
    async get(id) {
      return runs.has(id) ? structuredClone(runs.get(id)) : null;
    },
    async list(limit = 50) {
      return [...runs.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
    },
  };
}

export function createFileStore(dir = defaultDir()) {
  return {
    kind: 'file',
    dir,
    async save(run) {
      if (!SAFE_ID.test(run.id)) throw new Error('Invalid run id');
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, `${run.id}.json`), `${JSON.stringify(run, null, 2)}\n`, 'utf8');
      return run;
    },
    async get(id) {
      if (!SAFE_ID.test(id)) return null;
      try {
        return JSON.parse(await readFile(join(dir, `${id}.json`), 'utf8'));
      } catch {
        return null;
      }
    },
    async list(limit = 50) {
      let files = [];
      try {
        files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
      } catch {
        return [];
      }
      const runs = await Promise.all(files.map((f) => readFile(join(dir, f), 'utf8').then(JSON.parse).catch(() => null)));
      return runs.filter(Boolean).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
    },
  };
}

export function createSupabaseStore(client = getSupabaseClient()) {
  const table = 'brain_agent_runs';
  return {
    kind: 'supabase',
    async save(run) {
      const { error } = await client.from(table).upsert({
        id: run.id,
        agent: run.agent,
        verdict: run.verdict,
        created_at: run.created_at,
        updated_at: new Date().toISOString(),
        data: run,
      });
      if (error) throw new Error(`Supabase save failed: ${error.message}`);
      return run;
    },
    async get(id) {
      if (!SAFE_ID.test(id)) return null;
      const { data, error } = await client.from(table).select('data').eq('id', id).maybeSingle();
      if (error) throw new Error(`Supabase get failed: ${error.message}`);
      return data?.data ?? null;
    },
    async list(limit = 50) {
      const { data, error } = await client.from(table).select('data').order('created_at', { ascending: false }).limit(limit);
      if (error) throw new Error(`Supabase list failed: ${error.message}`);
      return (data ?? []).map((row) => row.data);
    },
  };
}

export function createDefaultStore() {
  return isSupabaseConfigured() ? createSupabaseStore() : createFileStore();
}
