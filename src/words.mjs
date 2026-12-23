// Words, keywords and negation. No model, no network.
// Text is compared without case and without accents: "Trie mes e-mails" = "trie mes e-mails".

// NFKD also turns full-width letters (ｎｅ) into plain ones; invisible characters (zero-width space, soft hyphen) are removed,
// so they cannot hide a negation.
export const fold = text => String(text ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\p{Cf}/gu, '')
  .replace(/[’‘ʼ`´\uFF07]/g, "'").replace(/œ/g, 'oe').replace(/Œ/g, 'oe').replace(/æ/g, 'ae').replace(/Æ/g, 'ae').toLowerCase();

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A keyword counts only at the start of a word: "lent" is not in "excellent", "mail" matches "mails".
// End it with "$" to ask for the whole word only: "pc$" matches "pc" but not "pcs".
export const safeTest = (re, t) => { re.lastIndex = 0; const ok = re.test(String(t ?? '')); re.lastIndex = 0; return ok; };

export function keywordMatcher(keywords) {
  if (keywords == null) return null;
  const all = Array.isArray(keywords) ? keywords : [keywords];
  // A RegExp is tested on its own, with its own flags, on the raw and the folded text (lastIndex reset: /g is safe).
  const regexps = all.filter(k => k instanceof RegExp);
  const parts = all.filter(k => k != null && !(k instanceof RegExp)).map(k => {
    let w = fold(k).trim();
    const whole = w.endsWith('$');
    if (whole) w = w.slice(0, -1).trim();
    return w ? escape(w).replace(/\s+/g, '\\s+') + (whole ? `(?!\\p{L}|\\p{N})` : '') : null; // "$" alone matches nothing
  }).filter(Boolean);
  if (!parts.length && !regexps.length) return null;
  const re = parts.length ? new RegExp(`(?<!\\p{L}|\\p{N})(?:${parts.join('|')})`, 'iu') : null;
  return t => (re ? re.test(fold(t)) : false) || regexps.some(r => safeTest(r, t) || safeTest(r, fold(t)));
}

// Negation: when the user's sentence says "don't", the router never runs an action on its own.
// It is checked on the whole sentence: when in doubt, ask.
export const NEGATIONS = {
  fr: ["ne", "n'", "pas", "jamais", "rien", "aucun", "aucune", "non", "ni", "sans", "arrete de", "arretez de", "evite de"],
  en: ["not", "don't", "never", "no", "nothing", "none", "neither", "nor", "stop", "avoid", "can't", "cannot", "doesn't", "isn't", "didn't", "won't", "shouldn't"],
};

export function negationMatcher(option = ['fr', 'en']) {
  if (option === false || option == null) return () => false;
  if (option instanceof RegExp) return t => safeTest(option, fold(t));
  if (typeof option === 'function') return option;
  // Languages ('fr', 'en'), or { words: [...] } for your own list.
  if (typeof option === 'object' && !Array.isArray(option) && Array.isArray(option.words)) option = [option];
  const langs = Array.isArray(option) ? option : [option];
  const words = langs.flatMap(l => {
    if (l && typeof l === 'object' && Array.isArray(l.words)) return l.words.map(String);
    if (!NEGATIONS[l]) throw new Error(`negation: unknown language "${l}" (use 'fr', 'en', a RegExp, a function or { words: [...] })`);
    return NEGATIONS[l];
  });
  if (!words.length) return () => false;
  // "n'" is followed by a letter ("n'utilise"), every other word stands alone.
  const parts = words.map(w => { const f = fold(w).trim(); return f.endsWith("'") ? escape(f) : escape(f).replace(/\s+/g, '\\s+') + `(?![\\p{L}\\p{N}])`; });
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})`, 'iu');
  return t => re.test(fold(t));
}

// Exact commands: buttons and fixed phrases. Punctuation and spacing do not count.
export const commandKey = t => fold(t).replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

