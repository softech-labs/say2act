// The instructions given to an OpenAI-compatible model, and the reading of its answer.

const LANG = {
  fr: {
    intro: 'Actions que tu peux proposer (l’application les fait vraiment, l’utilisateur garde la main) :',
    rule: 'Si le message demande clairement une de ces actions, écris une ligne ACTION: id (une seule, l’identifiant exact) et au plus une phrase courte. Pour une question, une discussion, un conseil, une explication ou un texte à écrire, réponds toi-même, sans ligne ACTION.',
  },
  en: {
    intro: 'Actions you can propose (the app really performs them, the user stays in control):',
    rule: 'If the message clearly asks for one of these actions, write one line ACTION: id (only one, the exact id) and at most one short sentence. For a question, a chat, advice, an explanation or a text to write, answer yourself, with no ACTION line.',
  },
};

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();

export function buildPrompt(actions, { lang = 'fr' } = {}) {
  const L = LANG[lang] || LANG.en;
  const lines = actions.map(a => `- ${a.id} : ${oneLine(a.when || a.description || a.id)}`);
  return `${L.intro}\n${lines.join('\n')}\n${L.rule}`;
}

// Reads "ACTION: id" lines. Tolerates a bullet, **bold** or `code`. Upper case only:
// "Action : …" in a normal sentence stays text. The ACTION lines are removed from the text.
// Only ids from `known` are kept (when given); the first known one wins.
// The line is trimmed first and must be short: no regex runs on a huge line (no ReDoS on a looping model).
const LINE = /^(?:[-*•]\s+)?[`*_]*\s*ACTION\s*[`*_]*\s*:\s*(.*)$/;
const MAX_REPLY = 200_000, MAX_LINE = 300;
export const toId = v => /[a-z0-9][a-z0-9_.-]*/.exec(String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''))?.[0]?.replace(/[.-]+$/, '') || null;

export function parseReply(reply, { known } = {}) {
  const ok = known ? new Set(known) : null;
  const kept = [], proposed = [];
  // Reasoning models (qwen3, deepseek-r1…) may write <think>…</think>: never read an ACTION in there.
  const clean = String(reply ?? '').slice(0, MAX_REPLY).replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '');
  for (const line of clean.split('\n')) {
    const short = line.length <= MAX_LINE * 4 ? line.trim() : '';
    const m = short.length <= MAX_LINE && short.includes('ACTION') ? LINE.exec(short) : null;
    if (!m) { kept.push(line); continue; }
    const id = toId(m[1].replace(/[`*_\s]+$/, ''));
    if (id) proposed.push(id);
  }
  const valid = ok ? proposed.filter(id => ok.has(id)) : proposed;
  return {
    action: valid[0] ?? null,
    proposed,                       // every id the model wrote, even unknown ones
    text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}
