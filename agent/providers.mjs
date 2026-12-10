// LLM provider adapters for the Ganesh agent wrapper.
// Every provider exposes: { name, model, async complete({ system, user, temperature, maxTokens }) -> { text, usage } }

const OPENAI_COMPATIBLE = {
  openai: { baseUrl: 'https://api.openai.com/v1', keyEnv: 'OPENAI_API_KEY' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', keyEnv: 'OPENROUTER_API_KEY' },
  xai: { baseUrl: 'https://api.x.ai/v1', keyEnv: 'XAI_API_KEY' },
  perplexity: { baseUrl: 'https://api.perplexity.ai', keyEnv: 'PERPLEXITY_API_KEY' },
  custom: { baseUrl: '', keyEnv: 'GANESH_LLM_API_KEY' },
};

export const SUPPORTED_PROVIDERS = ['mock', 'anthropic', ...Object.keys(OPENAI_COMPATIBLE)];

async function postJson(url, headers, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return JSON.parse(text);
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error(`LLM request timed out after ${timeoutMs}ms`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function openAICompatibleProvider({ name, baseUrl, apiKey, model, timeoutMs }) {
  return {
    name,
    model,
    async complete({ system, user, temperature = 0.2, maxTokens = 2000 }) {
      const json = await postJson(
        `${baseUrl.replace(/\/$/, '')}/chat/completions`,
        { authorization: `Bearer ${apiKey}` },
        {
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        },
        timeoutMs
      );
      return {
        text: json?.choices?.[0]?.message?.content ?? '',
        usage: json?.usage ?? null,
      };
    },
  };
}

function anthropicProvider({ apiKey, model, timeoutMs }) {
  return {
    name: 'anthropic',
    model,
    async complete({ system, user, temperature = 0.2, maxTokens = 2000 }) {
      const json = await postJson(
        'https://api.anthropic.com/v1/messages',
        { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        { model, system, temperature, max_tokens: maxTokens, messages: [{ role: 'user', content: user }] },
        timeoutMs
      );
      const text = (json?.content ?? [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('');
      return { text, usage: json?.usage ?? null };
    },
  };
}

// Deterministic offline provider. Used by tests, local dev, and as the safe default
// when no model is configured. It never claims evidence it was not given.
export function createMockProvider() {
  return {
    name: 'mock',
    model: 'ganesh-mock-1',
    async complete({ system, user }) {
      if (system.startsWith('You are the Recursive Critic')) {
        const unsupported = /"evidence":\s*\[\s*\]/.test(user);
        return {
          text: JSON.stringify({
            supported: !unsupported,
            unsupported_claims: unsupported ? ['(claims with empty evidence)'] : [],
            notes: unsupported ? 'Attach evidence or drop unsupported claims.' : 'All claims trace to evidence.',
          }),
          usage: null,
        };
      }
      if (system.startsWith('You are the Adaptive Router')) {
        return { text: JSON.stringify({ agent: 'GaneshCore', confidence: 0.5, reason: 'mock router' }), usage: null };
      }
      const role = /^ROLE: (\w+)/.exec(system)?.[1] ?? 'GaneshCore';
      const request = /REQUEST:\n([\s\S]*?)(\n\n[A-Z ]+:|$)/.exec(user)?.[1]?.trim() ?? user.slice(0, 200);
      return {
        text: JSON.stringify({
          summary: `[mock ${role}] Draft response for: ${request.slice(0, 120)}`,
          output: `## ${role} (mock)\n\nConfigure GANESH_LLM_PROVIDER to get a real answer.\n\nRequest: ${request}`,
          claims: [{ text: 'The request was received by the agent.', evidence: [`input: ${request.slice(0, 80)}`] }],
          confidence: 0.8,
          proposed_actions: [],
        }),
        usage: null,
      };
    },
  };
}

/**
 * Build a provider from env (or explicit overrides).
 * GANESH_LLM_PROVIDER = mock | anthropic | openai | openrouter | xai | perplexity | custom
 * GANESH_LLM_MODEL    = model id (required for real providers)
 * GANESH_LLM_BASE_URL = override base URL (required for custom)
 * GANESH_LLM_API_KEY  = override API key for any provider
 */
export function createProvider(overrides = {}, env = process.env) {
  const name = (overrides.provider ?? env.GANESH_LLM_PROVIDER ?? 'mock').trim().toLowerCase();
  const model = (overrides.model ?? env.GANESH_LLM_MODEL ?? '').trim();
  const timeoutMs = Number(overrides.timeoutMs ?? env.GANESH_LLM_TIMEOUT_MS ?? 20000);

  if (name === 'mock') return createMockProvider();
  if (!model) throw new Error(`GANESH_LLM_MODEL is required when GANESH_LLM_PROVIDER=${name}`);

  if (name === 'anthropic') {
    const apiKey = (overrides.apiKey ?? env.GANESH_LLM_API_KEY ?? env.ANTHROPIC_API_KEY ?? '').trim();
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY (or GANESH_LLM_API_KEY) is required');
    return anthropicProvider({ apiKey, model, timeoutMs });
  }

  const preset = OPENAI_COMPATIBLE[name];
  if (!preset) throw new Error(`Unsupported GANESH_LLM_PROVIDER "${name}". Use one of: ${SUPPORTED_PROVIDERS.join(', ')}`);
  const baseUrl = (overrides.baseUrl ?? env.GANESH_LLM_BASE_URL ?? preset.baseUrl).trim();
  if (!baseUrl) throw new Error('GANESH_LLM_BASE_URL is required for the custom provider');
  const apiKey = (overrides.apiKey ?? env.GANESH_LLM_API_KEY ?? env[preset.keyEnv] ?? '').trim();
  if (!apiKey) throw new Error(`${preset.keyEnv} (or GANESH_LLM_API_KEY) is required`);
  return openAICompatibleProvider({ name, baseUrl, apiKey, model, timeoutMs });
}

/** Critic may run on a different model for independence (GANESH_CRITIC_PROVIDER / GANESH_CRITIC_MODEL). */
export function createCriticProvider(primary, env = process.env) {
  if (!env.GANESH_CRITIC_PROVIDER && !env.GANESH_CRITIC_MODEL) return primary;
  return createProvider(
    {
      provider: env.GANESH_CRITIC_PROVIDER ?? env.GANESH_LLM_PROVIDER,
      model: env.GANESH_CRITIC_MODEL ?? env.GANESH_LLM_MODEL,
      apiKey: env.GANESH_CRITIC_API_KEY,
      baseUrl: env.GANESH_CRITIC_BASE_URL,
    },
    env
  );
}

/** Extract the first JSON object from model text (handles code fences and chatter). */
export function parseJsonObject(text) {
  if (typeof text !== 'string') return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
