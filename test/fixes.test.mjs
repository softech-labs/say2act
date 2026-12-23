import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRouter, parseReply, keywordMatcher, negationMatcher, fold } from '../src/index.mjs';

const ACTIONS = [
  { id: 'mails', when: 'trier ses mails', keywords: ['mail', 'boîte'], commands: ['Trier mes mails'] },
  { id: 'cleanup', when: 'faire de la place', keywords: ['place', 'disque'] },
];

test('a RegExp with the g flag gives the same answer every time', () => {
  const k = keywordMatcher(/été/g);
  assert.deepEqual([k('cet été'), k('cet été'), k('cet été')], [true, true, true]);
  const n = negationMatcher(/\bpas\b/g);
  assert.deepEqual([n('ne pas'), n('ne pas'), n('ne pas')], [true, true, true]);
  const r = createRouter({ actions: ACTIONS, commands: [{ match: /^rappelle-moi (.+)/gi, id: 'rem' }] });
  for (let i = 0; i < 3; i++) assert.equal(r.command('rappelle-moi demain').match[1], 'demain');
});

test('a RegExp inside a keyword list keeps its flags and may use any syntax', () => {
  assert.ok(keywordMatcher([/\-mail/])('e-mail'));           // threw "Invalid escape" (u flag)
  assert.ok(keywordMatcher(['x', /été/])('cet été'));         // never matched (text folded, source not)
  assert.ok(keywordMatcher([/^mail$/m])('ok\nmail'));          // m flag was lost
});

test('a keyword that is only "$" matches nothing', () => {
  assert.equal(keywordMatcher(['$']), null);
  assert.ok(!keywordMatcher(['mail', ' $'])('bonjour !'));
});

test('every apostrophe and the œ ligature are folded', () => {
  const n = negationMatcher();
  for (const t of ['n’efface rien', 'n‘efface rien', 'nʼefface rien']) assert.ok(n(t), t);
  assert.equal(fold('Cœur'), 'coeur');
  assert.ok(keywordMatcher(['coeur'])('mon cœur'));
});

test('parseReply never reads an ACTION inside <think>', () => {
  const p = parseReply('<think>\nil veut peut-être\nACTION: cleanup\n</think>\nBonjour !', { known: ['cleanup'] });
  assert.equal(p.action, null); assert.equal(p.text, 'Bonjour !');
  assert.equal(parseReply('<think>bla</think>\nACTION: mails').action, 'mails');
  assert.equal(parseReply('<think>pas fini ACTION: mails').action, null);
});

test('action ids the model can always write back', () => {
  assert.throws(() => createRouter({ actions: [{ id: 'clean-', when: 'x' }] }));
  assert.throws(() => createRouter({ actions: [{ id: 'clean.', when: 'x' }] }));
  assert.doesNotThrow(() => createRouter({ actions: [{ id: 'a', when: 'x' }, { id: 'v1.2_b', when: 'y' }] }));
});

test('commands: no silent overwrite, no empty key, a plain string returns its own key', () => {
  assert.throws(() => createRouter({ actions: ACTIONS, commands: [{ match: 'trier mes mails !', id: 'help' }] }));
  assert.throws(() => createRouter({ actions: ACTIONS, commands: ['?'] }));
  assert.throws(() => createRouter({ actions: ACTIONS, commands: ['👍'] }));
  const r = createRouter({ actions: ACTIONS, commands: ['Aide'] });
  assert.deepEqual(r.command('aide !'), { id: 'aide', source: 'command' });
});

test('when embeddings fail, the model still gets every action', async () => {
  const many = Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, when: `w${i}`, keywords: [`k${i}`] }));
  let prompt = '';
  const r = createRouter({ actions: many, shortlist: 2, embed: async () => { throw new Error('ollama off'); }, chat: async m => { prompt = m[0].content; return 'ACTION: a3'; } });
  const out = await r.route('fais k3');
  assert.equal(out.source, 'model'); assert.equal(out.id, 'a3');
  assert.equal(prompt.split('\n').filter(l => l.startsWith('- ')).length, 6);
});

test('a broken embedder gives a clear error and is tried again', async () => {
  let n = 0;
  const r = createRouter({ actions: ACTIONS, embed: async t => (++n === 1 ? t.slice(1).map(() => [1]) : t.map(() => [1, 0])) });
  await assert.rejects(r.nearest('x'), /embed: bad answer/);
  assert.equal((await r.nearest('x', 99)).length, 2);
  assert.equal((await r.nearest('x', -1)).length, 0);
});

test('action vectors are computed once, even for parallel calls', async () => {
  let n = 0;
  const r = createRouter({ actions: ACTIONS, embed: async t => { n++; await new Promise(ok => setTimeout(ok, 5)); return t.map(() => [1, 0]); } });
  await Promise.all([r.nearest('x'), r.nearest('y')]);
  assert.equal(n, 3); // 1 for the actions + 2 questions
});

test('a model answer that is not text falls back to keywords with an error', async () => {
  for (const rep of [42, { a: 1 }, null]) {
    const r = createRouter({ actions: ACTIONS, chat: async () => rep });
    const out = await r.route('fais de la place');
    assert.equal(out.source, 'keywords'); assert.equal(out.id, 'cleanup');
    assert.match(out.error, /not text/);
  }
});

// ---- Known limits (choice: "when in doubt, ask"). These tests pin the current behaviour. ----
test('limits: negation words that are often not a refusal still ask', () => {
  const r = createRouter({ actions: ACTIONS });
  for (const t of ['pas de souci, trie mes mails', 'pas mal, trie mes mails', 'sans doute, trie mes mails', 'n’oublie pas de trier mes mails', 'trie n’importe quel mail', 'je ne sais pas, trie mes mails'])
    assert.equal(r.decide('mails', t), 'ask', t);
  assert.equal(r.decide('mails', 'non, trie mes mails'), 'ask');
  // Not caught: "dont" without apostrophe (in French, "dont" is a normal word).
  assert.equal(r.decide('mails', 'le dossier dont je parle, trie ses mails'), 'run');
});

test('a sentence with the keywords of two actions asks first', async () => {
  const r = createRouter({ actions: ACTIONS, chat: async () => 'ACTION: cleanup' });
  const out = await r.route('fais de la place dans ma boîte mail');
  assert.equal(out.id, 'cleanup'); assert.equal(out.decision, 'ask');
});
