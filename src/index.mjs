// say2act : turns a sentence into an action, safely, for small language models.
// The model PROPOSES, the user's sentence DECIDES.
import { fold, keywordMatcher, negationMatcher, commandKey } from './words.mjs';
import { buildPrompt, parseReply } from './prompt.mjs';
import { cosine } from './clients.mjs';

export { fold, keywordMatcher, negationMatcher, commandKey, NEGATIONS } from './words.mjs';
export { buildPrompt, parseReply } from './prompt.mjs';
export { openAICompatible, ollamaEmbedder, cosine } from './clients.mjs';

const RISKS = new Set(['run', 'ask']);
const ID = /^[a-z0-9](?:[a-z0-9_.-]*[a-z0-9_])?$/; // no trailing "." or "-": toId() strips them

/**
 * @param {object} o
 * @param {Array<{id:string, when:string, keywords?:string[]|RegExp, risk?:'run'|'ask', commands?:string[], examples?:string[]}>} o.actions
 * @param {Array<string|RegExp|{match:string|RegExp, id:string}>} [o.commands]  exact phrases and patterns, answered with no model
 * @param {string|string[]|RegExp|Function|{words:string[]}|false} [o.negation]  'fr', 'en', both (default) or your own
 * @param {Function} [o.chat]   async (messages) => text, e.g. openAICompatible(...)
 * @param {Function} [o.embed]  async (texts[]) => vectors, e.g. ollamaEmbedder(...)
 * @param {'fr'|'en'} [o.lang]  language of the prompt block (default 'fr')
 * @param {number} [o.shortlist]  with `embed`: send only the k closest actions to the model (0 = all)
 * @param {number} [o.minScore]  meaning score kept in the shortlist (0 to 1, default 0.35)
 * @param {number} [o.maxRunLength]  a longer sentence (often pasted text) never runs on its own (default 400)
 */
export function createRouter({ actions, commands = [], negation = ['fr', 'en'], chat = null, embed = null, lang = 'fr', shortlist = 0, minScore = 0.35, maxRunLength = 400 } = {}) {
  if (!Array.isArray(actions) || !actions.length) throw new Error('createRouter: actions is required');
  const byId = new Map();
  for (const a of actions) {
    if (!a || !ID.test(String(a.id))) throw new Error(`createRouter: bad action id "${a?.id}" (lowercase letters, digits, _ . -)`);
    if (byId.has(a.id)) throw new Error(`createRouter: duplicate action id "${a.id}"`);
    const risk = a.risk ?? 'run';
    if (!RISKS.has(risk)) throw new Error(`createRouter: risk of "${a.id}" must be "run" or "ask"`);
    byId.set(a.id, { ...a, risk, match: keywordMatcher(a.keywords) });
  }
  const isNegative = negationMatcher(negation);

  // Exact commands: an action's own commands, then the global list.
  const exact = new Map(), patterns = [];
  const addExact = (text, id) => {
    const k = commandKey(text);
    if (!k) throw new Error(`createRouter: command "${text}" has no letter or digit`);
    if (exact.has(k) && exact.get(k) !== id) throw new Error(`createRouter: command "${text}" is used twice`);
    exact.set(k, id);
  };
  for (const a of byId.values()) for (const c of a.commands || []) addExact(c, a.id);
  for (const c of commands) {
    if (c == null) continue;
    const m = typeof c === 'object' && !(c instanceof RegExp) ? c : { match: c, id: null };
    if (m.match instanceof RegExp) patterns.push(m); else addExact(m.match, m.id ?? commandKey(m.match));
  }

  /** A button or an exact phrase: no model, no waiting. */
  function command(text) {
    const k = commandKey(text);
    if (!k) return null;
    if (exact.has(k)) return withDecision({ id: exact.get(k), source: 'command' });
    const p = patterns.find(p => { p.match.lastIndex = 0; return p.match.test(String(text)); });
    if (!p) return null;
    p.match.lastIndex = 0;
    const match = p.match.exec(String(text)); p.match.lastIndex = 0; // exec keeps the groups, even with /g
    return withDecision({ id: p.id, source: 'pattern', match });
  }
  // A command is a click: it runs, except for an action marked risk 'ask'.
  const withDecision = c => (byId.has(c.id) ? { ...c, decision: byId.get(c.id).risk === 'ask' ? 'ask' : 'run' } : c);

  /**
   * What to do with an action, for THE USER'S sentence (never the model's text):
   * 'run'  – the sentence contains the action's keywords, no negation, no keyword of another action;
   * 'ask'  – show a button first (no keywords, a negation, two possible actions, a very long text, or a risky action);
   * null   – unknown action.
   */
  function decide(id, userText) {
    const a = byId.get(id);
    if (!a) return null;
    const t = String(userText ?? '');
    if (a.risk === 'ask' || t.length > maxRunLength || isNegative(t) || !a.match || !a.match(t)) return 'ask';
    if (byKeywords(t).some(other => other !== id)) return 'ask'; // "make room in my mailbox": two actions fit, ask
    return 'run';
  }

  /** Actions whose keywords are in the sentence, in the order they were declared. */
  function byKeywords(text) {
    const t = String(text ?? '');
    return [...byId.values()].filter(a => a.match?.(t)).map(a => a.id);
  }

  // ---- Meaning (optional): Ollama embeddings, computed once. ----
  let vectors = null;
  function ensureVectors() {
    if (vectors || !embed) return vectors;
    const list = [...byId.values()];
    const texts = list.map(a => [a.when, ...(a.examples || [])].filter(Boolean).join('\n'));
    vectors = Promise.resolve().then(() => embed(texts)).then(out => {
      if (!Array.isArray(out) || out.length !== list.length || !out.every(Array.isArray)) throw new Error('embed: bad answer');
      return new Map(list.map((a, i) => [a.id, out[i]]));
    });
    vectors.catch(() => { vectors = null; }); // try again next time
    return vectors;
  }
  /** The k actions closest in meaning to the sentence, with their score (0 to 1). Needs `embed`. */
  async function nearest(text, k = 5) {
    if (!embed) throw new Error('nearest: no embed function given');
    const v = await ensureVectors();
    const [q] = await embed([String(text ?? '')]);
    if (!Array.isArray(q)) throw new Error('embed: bad answer');
    return [...v].map(([id, vec]) => ({ id, score: cosine(q, vec) })).sort((a, b) => b.score - a.score).slice(0, Math.max(0, k));
  }

  /** The block to put in the model's system prompt (optionally only some actions). */
  const prompt = ids => buildPrompt((ids ? ids.map(i => byId.get(i)).filter(Boolean) : [...byId.values()]), { lang });

  /**
   * The whole path:
   * 1. empty → { type: 'empty' }
   * 2. exact command → { type: 'command', id }
   * 3. with `chat`: the model answers or proposes one action → { type: 'answer', text } or
   *    { type: 'action', id, decision: 'run'|'ask', text, source: 'model' }
   * 4. no model, or it fails: keywords → { type: 'action', source: 'keywords', ... } or { type: 'none' }
   * The model's text never reaches the action: the action gets the user's sentence.
   * untrusted: true when `system` or `history` holds outside text (a web page, an e-mail, a file).
   *   The model then only answers: no action is offered nor read (keywords still work without a model).
   */
  async function route(text, { system = '', history = [], signal, untrusted = false } = {}) {
    const t = String(text ?? '').trim();
    if (!t) return { type: 'empty' };
    const c = command(t);
    if (c) return { type: 'command', ...c };

    let error = null;
    if (chat) {
      try {
        let ids = null;
        if (embed && shortlist > 0 && byId.size > shortlist) {
          // Meaning search is a bonus: if Ollama's embeddings fail, the model still gets every action.
          const near = await nearest(t, shortlist).catch(e => { error = e; return null; });
          if (near) {
          ids = near.filter(n => n.score >= minScore).map(n => n.id);
          for (const id of byKeywords(t)) if (!ids.includes(id)) ids.push(id); // a keyword match is never dropped
          if (!ids.length) ids = near.map(n => n.id);
          }
        }
        const messages = [{ role: 'system', content: [system, untrusted ? '' : prompt(ids)].filter(Boolean).join('\n\n') }, ...history, { role: 'user', content: t }];
        const reply = await chat(messages, { signal });
        if (typeof reply !== 'string') throw new Error('chat: the answer is not text');
        const read = parseReply(reply, { known: untrusted ? [] : ids ?? [...byId.keys()] });
        if (read.action) return { type: 'action', id: read.action, decision: decide(read.action, t), text: read.text, source: 'model' };
        if (read.text) return { type: 'answer', text: read.text, source: 'model', ignored: read.proposed };
      } catch (e) { error = e; }
    }
    const found = byKeywords(t);
    if (found.length === 1) return { type: 'action', id: found[0], decision: decide(found[0], t), source: 'keywords', ...(error ? { error: error.message } : {}) };
    if (found.length > 1) return { type: 'choose', ids: found, source: 'keywords', ...(error ? { error: error.message } : {}) };
    return { type: 'none', ...(error ? { error: error.message } : {}) };
  }

  return { route, command, decide, byKeywords, nearest, prompt, parse: r => parseReply(r, { known: [...byId.keys()] }), actions: () => [...byId.values()].map(({ match, ...a }) => a) };
}
