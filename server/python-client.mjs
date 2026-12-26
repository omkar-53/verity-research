import { modelUsage } from './usage.mjs';

export function pythonEnabled(env) {
  return Boolean(env.PYTHON_ENGINE_URL);
}

export function validatePythonConfiguration(env) {
  if (!pythonEnabled(env)) return;
  if (!env.PYTHON_ENGINE_TOKEN) throw Error('Configure PYTHON_ENGINE_TOKEN for the Python engine.');
  const url = new URL(env.PYTHON_ENGINE_URL);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('PYTHON_ENGINE_URL must be an HTTP or HTTPS service URL without credentials.');
  }
}

export async function pythonRequest(env, path, body) {
  validatePythonConfiguration(env);
  const signal = AbortSignal.timeout(path === '/plan' ? 100_000 : 420_000);
  try {
    const response = await fetch(new URL(path, env.PYTHON_ENGINE_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.PYTHON_ENGINE_TOKEN },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const messages = {
        401: 'The Python engine could not authenticate the research service.',
        403: 'The Python engine denied the request.',
        422: 'The Python engine could not process the research plan or evidence.',
        504: 'The research model timed out. You can retry this investigation.',
      };
      throw Object.assign(new Error(messages[response.status] || 'The Python engine is temporarily unavailable.'),
        { status: response.status });
    }
    return await response.json();
  } catch (error) {
    if (signal.aborted) {
      throw Object.assign(new Error('The Python engine timed out. You can retry this investigation.'), { status: 504 });
    }
    if (error.status) throw error;
    throw Object.assign(new Error('The Python engine is temporarily unavailable.'), { status: 503 });
  }
}

export function pythonUsage(env, usage = []) {
  return usage.map((item) => item.kind === 'embedding'
    ? { kind: 'embedding', provider: item.provider, model: item.model, inputTokens: item.inputTokens || 0 }
    : modelUsage(env, item.provider === 'gemini' ? 'Gemini' : 'OpenAI-compatible',
    item.model, item.inputTokens || 0, item.outputTokens || 0, item.thinkingTokens || 0));
}

export function pythonSettings(settings) {
  return settings ? { provider: settings.provider, model: settings.model, apiKey: settings.apiKey } : null;
}

export function pythonModelSettings(env, settings) {
  return pythonSettings(settings) || (env.GEMINI_API_KEY ? {
    provider: 'gemini', model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite', apiKey: env.GEMINI_API_KEY,
  } : null);
}

export async function pythonPlan(env, claim, settings) {
  const { usage = [], ...plan } = await pythonRequest(env, '/plan', {
    claim, settings: pythonModelSettings(env, settings),
  });
  return { plan, usage: pythonUsage(env, usage) };
}
