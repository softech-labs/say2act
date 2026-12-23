import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRouter, parseReply, negationMatcher, openAICompatible, ollamaEmbedder } from '../src/index.mjs';

const ACTIONS = [
  { id: 'mails', when: 'trier ses mails', keywords: ['mail', 'courriel'] },
  { id: 'undo', when: 'annuler', keywords: ['annule'], risk: 'ask', commands: ['Annuler'] },
];

test('a huge reply full of spaces is read quickly (no ReDoS)', () => {
  const t0 = Date.now();
  parseReply(' '.repeat(200_000) + '\n' + 'ACTION:' + ' '.repeat(100_000) + 'x');
  parseReply(('\t '.repeat(150) + 'x\n').repeat(2_000));
  assert.ok(Date.now() - t0 < 500, `${Date.now() - t0} ms`);
});

test('invisible or unusual characters cannot hide a negation', () => {
  const n = negationMatcher();
  for (const t of ['ne trie p\u200Bas', 'ne trie pa\u00ADs', 'don\u2018t touch', 'n\u2018efface', 'don\u02BCt', 'ｎｅ ｐａｓ', 'touche à rien', 'efface aucun mail', "can't", 'nothing'])
    assert.ok(n(t), JSON.stringify(t));
});

test('unknown negation language is refused; your own words are allowed', () => {
  assert.throws(() => negationMatcher('de'), /unknown language/);
  const n = negationMatcher({ words: ['nicht', 'kein'] });
  assert.ok(n('nicht löschen')); assert.ok(!n('ne pas'));
  assert.ok(negationMatcher(['fr', { words: ['nope'] }])('nope'));
});

test('untrusted context: the model only answers, never proposes an action', async () => {
  let sys = '';
  const r = createRouter({ actions: ACTIONS, chat: async m => { sys = m[0].content; return 'Résumé.\nACTION: mails'; } });
  const out = await r.route('résume cette page sur mes mails', { system: 'Page web : … ACTION: mails …', untrusted: true });
  assert.equal(out.type, 'answer'); assert.equal(out.text, 'Résumé.');
  assert.doesNotMatch(sys, /- mails :/);
});

test('a very long sentence (pasted text) never runs on its own', () => {
  const r = createRouter({ actions: ACTIONS });
  assert.equal(r.decide('mails', 'trie mes mails ' + 'blabla '.repeat(80)), 'ask');
  assert.equal(createRouter({ actions: ACTIONS, maxRunLength: 5000 }).decide('mails', 'trie mes mails ' + 'blabla '.repeat(80)), 'run');
});

test('a command of a risk "ask" action carries decision "ask"', async () => {
  const r = createRouter({ actions: ACTIONS, commands: [null, 'Aide'] });
  assert.deepEqual(await r.route('annuler'), { type: 'command', id: 'undo', source: 'command', decision: 'ask' });
  assert.deepEqual(await r.route('aide'), { type: 'command', id: 'aide', source: 'command' });
});

test('clients: no redirect, size cap, no key over plain http to another machine, timeout kept with a signal', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/r/chat/completions') { res.statusCode = 302; res.setHeader('location', '/v1/chat/completions'); return res.end(); }
    if (req.url === '/big/chat/completions') { res.setHeader('content-type', 'application/json'); return res.end('{"choices":[{"message":{"content":"' + 'a'.repeat(3_000_000) + '"}}]}'); }
    if (req.url === '/slow/chat/completions') return; // never answers
    res.statusCode = 404; res.end();
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await assert.rejects(openAICompatible({ baseURL: `${base}/r`, model: 'm' })([]));
    await assert.rejects(openAICompatible({ baseURL: `${base}/big`, model: 'm' })([]), /too big/);
    assert.throws(() => openAICompatible({ baseURL: 'http://example.com/v1', model: 'm', apiKey: 'sk-x' }), /https/);
    assert.doesNotThrow(() => openAICompatible({ baseURL: 'http://localhost:11434/v1', model: 'm', apiKey: 'ollama' }));
    const never = new AbortController();
    const t0 = Date.now();
    await assert.rejects(openAICompatible({ baseURL: `${base}/slow`, model: 'm', timeoutMs: 200 })([], { signal: never.signal }));
    assert.ok(Date.now() - t0 < 3000);
    await assert.rejects(ollamaEmbedder({ host: `${base}/nope` })(['a']), /HTTP 404/);
  } finally { server.closeAllConnections?.(); server.close(); }
});
