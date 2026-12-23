import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRouter, parseReply, keywordMatcher, negationMatcher, openAICompatible, ollamaEmbedder, cosine } from '../src/index.mjs';

const ACTIONS = [
  { id: 'mails', when: 'trier ses mails, se désabonner des newsletters', keywords: ['mail', 'e-mail', 'courriel', 'newsletter', 'boîte'], commands: ['Trier mes mails'] },
  { id: 'cleanup', when: 'faire de la place sur le disque', keywords: ['place', 'disque', 'doublon', 'pc$'] },
  { id: 'undo', when: 'annuler la dernière action', keywords: ['annule'], risk: 'ask' },
];

test('keywords count at the start of a word, accents and case ignored', () => {
  const m = keywordMatcher(['lent', 'mail', 'pc$', 'boite']);
  assert.ok(m('Mon ordi est LENT'));
  assert.ok(!m('excellent travail'));
  assert.ok(m('trie mes mails'));
  assert.ok(m('ma BOÎTE est pleine'));
  assert.ok(m('mon pc rame'));
  assert.ok(!m('trois pcs'));
  assert.ok(!keywordMatcher([]));
  assert.ok(keywordMatcher(/d[ée]sabonn/)('désabonne-moi'));
});

test('negation in French and English', () => {
  const n = negationMatcher();
  for (const t of ['ne trie pas mes mails', "n’efface rien", 'surtout pas', 'jamais ça', "don't sort my mail", 'do not delete', 'never']) assert.ok(n(t), t);
  for (const t of ['trie mes mails', 'le dossier dont je parle', 'sort my inbox', 'nettoie mon pc']) assert.ok(!n(t), t);
  assert.ok(!negationMatcher(false)('ne pas'));
  assert.ok(negationMatcher('en')("don't"));
  assert.ok(!negationMatcher('en')('ne trie pas'));
});

test('exact commands and patterns answer with no model', async () => {
  let calls = 0;
  const r = createRouter({ actions: ACTIONS, commands: [{ match: /^rappelle-moi\s+(.+)/i, id: 'reminder' }, { match: 'Aide', id: 'help' }], chat: async () => { calls++; return 'x'; } });
  assert.deepEqual(await r.route('  trier mes MAILS !'), { type: 'command', id: 'mails', source: 'command', decision: 'run' });
  assert.equal((await r.route('aide')).id, 'help');
  const p = await r.route('Rappelle-moi demain à 9 h');
  assert.equal(p.id, 'reminder'); assert.equal(p.match[1], 'demain à 9 h');
  assert.equal((await r.route('   ')).type, 'empty');
  assert.equal(calls, 0);
});

test('decide uses the user sentence: keywords, negation, risk', () => {
  const r = createRouter({ actions: ACTIONS });
  assert.equal(r.decide('mails', 'trie mes mails'), 'run');
  assert.equal(r.decide('mails', 'ne touche pas à mes mails'), 'ask');
  assert.equal(r.decide('mails', 'range un peu'), 'ask');
  assert.equal(r.decide('undo', 'annule ça'), 'ask');
  assert.equal(r.decide('nope', 'trie mes mails'), null);
});

test('the model answers freely or proposes one known action', async () => {
  const seen = [];
  const chat = async m => { seen.push(m); const u = m.at(-1).content; return u.includes('photosynth') ? 'La photosynthèse, c’est…' : 'Je trie ça.\nACTION: mails'; };
  const r = createRouter({ actions: ACTIONS, chat });
  assert.deepEqual(await r.route('c’est quoi la photosynthèse ?'), { type: 'answer', text: 'La photosynthèse, c’est…', source: 'model', ignored: [] });
  assert.deepEqual(await r.route('peux-tu trier mes mails ?'), { type: 'action', id: 'mails', decision: 'run', text: 'Je trie ça.', source: 'model' });
  // The model pushes an action the sentence does not ask for: a button, not a run.
  assert.equal((await r.route('tu peux regarder ?')).decision, 'ask');
  assert.match(seen[0][0].content, /- mails : trier ses mails/);
  assert.match(seen[0][0].content, /ACTION: id/);
});

test('an unknown id from the model is never an action', async () => {
  const r = createRouter({ actions: ACTIONS, chat: async () => 'ACTION: rm-rf\nD’accord.' });
  const out = await r.route('efface tout');
  assert.equal(out.type, 'answer'); assert.deepEqual(out.ignored, ['rm-rf']);
});

test('when the model fails, keywords take over (and say why)', async () => {
  const r = createRouter({ actions: ACTIONS, chat: async () => { throw new Error('down'); } });
  assert.deepEqual(await r.route('fais de la place sur mon disque'), { type: 'action', id: 'cleanup', decision: 'run', source: 'keywords', error: 'down' });
  assert.deepEqual(await r.route('bonjour'), { type: 'none', error: 'down' });
  const r2 = createRouter({ actions: ACTIONS });
  assert.deepEqual((await r2.route('trie les mails et fais de la place')).ids, ['mails', 'cleanup']);
});

test('parseReply tolerates bullets, bold, code, accents, and keeps normal sentences', () => {
  assert.equal(parseReply('- **ACTION:** `mails`').action, 'mails');
  assert.equal(parseReply('ACTION : Santé (vérifier)').action, 'sante');
  assert.equal(parseReply('Action : je trie').action, null);
  const p = parseReply('Ok.\nACTION: nope\nACTION: mails\nBye', { known: ['mails'] });
  assert.equal(p.action, 'mails'); assert.deepEqual(p.proposed, ['nope', 'mails']); assert.equal(p.text, 'Ok.\nBye');
});

test('createRouter refuses bad configurations', () => {
  assert.throws(() => createRouter({}));
  assert.throws(() => createRouter({ actions: [{ id: 'Bad Id', when: 'x' }] }));
  assert.throws(() => createRouter({ actions: [{ id: 'a', when: 'x' }, { id: 'a', when: 'y' }] }));
  assert.throws(() => createRouter({ actions: [{ id: 'a', when: 'x', risk: 'maybe' }] }));
});

test('meaning: nearest and shortlist with a fake embedder', async () => {
  // A toy embedding: counts of a few letters.
  const toy = t => [...'aeiourst'].map(c => (t.toLowerCase().match(new RegExp(c, 'g')) || []).length);
  let embedCalls = 0;
  const embed = async texts => { embedCalls++; return texts.map(toy); };
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, when: `action ${'x'.repeat(i)}`, keywords: [`motcle${i}`] }));
  many.push({ id: 'mails', when: 'trier les mails', keywords: ['mail'] });
  let prompt = '';
  const r = createRouter({ actions: many, embed, shortlist: 3, minScore: 0.99, chat: async m => { prompt = m[0].content; return 'ok'; } });
  const near = await r.nearest('trier les mails', 2);
  assert.equal(near[0].id, 'mails'); assert.ok(near[0].score > 0.99);
  await r.route('trier mes mails et motcle7');
  assert.match(prompt, /- mails :/); assert.match(prompt, /- a7 :/); // keyword match kept in the shortlist
  assert.ok(prompt.split('\n').filter(l => l.startsWith('- ')).length < 13);
  await r.nearest('x'); assert.equal(embedCalls, 4); // action vectors computed once
  await assert.rejects(createRouter({ actions: ACTIONS }).nearest('x'));
  assert.equal(cosine([1, 0], [0, 1]), 0); assert.equal(cosine([0, 0], [1, 1]), 0);
});

test('clients talk HTTP on the local machine (no internet needed)', async () => {
  const got = [];
  const server = createServer((req, res) => {
    let body = ''; req.on('data', c => (body += c)); req.on('end', () => {
      got.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/chat/completions') return res.end(JSON.stringify({ choices: [{ message: { content: 'ACTION: mails' } }] }));
      if (req.url === '/api/embed') return res.end(JSON.stringify({ embeddings: got.at(-1).body.input.map(() => [1, 2]) }));
      res.statusCode = 500; res.end('{}');
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const chat = openAICompatible({ baseURL: `${base}/v1/`, model: 'qwen3:4b', apiKey: 'sk-test' });
    assert.equal(await chat([{ role: 'user', content: 'hi' }]), 'ACTION: mails');
    assert.equal(got[0].auth, 'Bearer sk-test'); assert.equal(got[0].body.model, 'qwen3:4b');
    const embed = ollamaEmbedder({ host: base });
    assert.deepEqual(await embed(['a', 'b']), [[1, 2], [1, 2]]);
    assert.equal(got[1].body.model, 'nomic-embed-text');
    const bad = openAICompatible({ baseURL: `${base}/nope`, model: 'm', apiKey: 'sk-secret-123' });
    await assert.rejects(bad([]), e => /HTTP 500/.test(e.message) && !e.message.includes('sk-secret'));
    assert.throws(() => openAICompatible({}));
  } finally { server.close(); }
});
