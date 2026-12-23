// Two tiny clients built on fetch (Node 20.3+). No key is ever logged or put in an error message.

const trim = u => String(u).replace(/\/+$/, '');
const MAX_BYTES = 2 * 1024 * 1024;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const deadline = (signal, ms) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));

// Reads at most `max` bytes of JSON: a broken or hostile server cannot fill the memory.
async function readJSON(res, max = MAX_BYTES) {
  if (!res.body) return res.json();
  const reader = res.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('answer too big'); }
    parts.push(value);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

// A key never travels in clear text to another machine.
function checkKeyURL(url, apiKey) {
  if (!apiKey) return;
  const u = new URL(url);
  if (u.protocol !== 'https:' && !LOCAL.has(u.hostname)) throw new Error('openAICompatible: an apiKey needs an https:// address (or localhost)');
}

// A chat function for any OpenAI-compatible service: Ollama (http://127.0.0.1:11434/v1),
// OpenRouter, NVIDIA, LM Studio, llama.cpp, vLLM…  Returns async (messages) => text.
export function openAICompatible({ baseURL, model, apiKey, temperature = 0.2, timeoutMs = 60_000, maxBytes = MAX_BYTES, headers = {}, fetch: f = globalThis.fetch } = {}) {
  if (!baseURL || !model) throw new Error('openAICompatible: baseURL and model are required');
  checkKeyURL(baseURL, apiKey);
  return async function chat(messages, { signal } = {}) {
    const res = await f(`${trim(baseURL)}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...headers, ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, messages, temperature, stream: false }),
      signal: deadline(signal, timeoutMs),
    });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`chat: HTTP ${res.status}`); }
    const data = await readJSON(res, maxBytes);
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new Error('chat: empty answer');
    return text;
  };
}

// An embedding function using Ollama's /api/embed: everything stays on the computer.
// Returns async (texts[]) => number[][].
export function ollamaEmbedder({ host = 'http://127.0.0.1:11434', model = 'nomic-embed-text', timeoutMs = 30_000, maxBytes = 32 * 1024 * 1024, fetch: f = globalThis.fetch } = {}) {
  return async function embed(texts, { signal } = {}) {
    const input = Array.isArray(texts) ? texts : [texts];
    const res = await f(`${trim(host)}/api/embed`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, input }),
      signal: deadline(signal, timeoutMs),
    });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`embed: HTTP ${res.status}`); }
    const data = await readJSON(res, maxBytes);
    const out = data?.embeddings;
    if (!Array.isArray(out) || out.length !== input.length) throw new Error('embed: bad answer');
    return out;
  };
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
