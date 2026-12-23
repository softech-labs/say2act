# say2act

**« Dis-le, il agit. » · "Say it, it acts."**

**FR** · Transforme une phrase en action, sans danger, pour les petits modèles de langage. Zéro dépendance.
**EN** · Turn a sentence into an action, safely, for small language models. Zero dependencies.

Born in [Dis Léo](https://github.com/softech-labs/dis-leo). Python has [semantic-router](https://github.com/aurelio-labs/semantic-router); Node had nothing that does all four things below.

## Français

Le modèle **propose**, la phrase de l'utilisateur **décide**.

1. **Commandes instantanées** : les boutons et phrases exactes passent sans attendre le modèle.
2. **Garde-fou des mots** : une action ne se lance que si la phrase de l'utilisateur contient ses mots-clés (en début de mot : « lent » n'est pas dans « excellent »). Une négation (« ne… pas », « jamais », « don't ») : on demande au lieu d'agir.
3. **Consigne et lecture de `ACTION: id`** pour tout modèle compatible OpenAI : Ollama, OpenRouter, NVIDIA, LM Studio, llama.cpp…
4. **En option, le tri par le sens** avec les empreintes d'Ollama : tout reste sur le PC. Utile quand on a des dizaines d'actions : seules les plus proches vont dans la consigne.

```js
import { createRouter, openAICompatible } from 'say2act';

const routeur = createRouter({
  actions: [
    { id: 'mails', when: 'trier ses mails', keywords: ['mail', 'courriel', 'newsletter'], commands: ['Trier mes mails'] },
    { id: 'annuler', when: 'annuler la dernière action', keywords: ['annule'], risk: 'ask' },
  ],
  chat: openAICompatible({ baseURL: 'http://127.0.0.1:11434/v1', model: 'qwen3:4b' }), // Ollama
});

await routeur.route('Trier mes mails');          // { type: 'command', id: 'mails', decision: 'run' } (sans modèle)
await routeur.route('peux-tu trier mes mails ?'); // { type: 'action', id: 'mails', decision: 'run', ... }
await routeur.route('ne touche pas à mes mails'); // ... decision: 'ask'  → montrer un bouton
await routeur.route('c’est quoi Douala ?');       // { type: 'answer', text: '…' }
```

`decision` vaut `'run'` (lancer) ou `'ask'` (demander d'abord). On demande aussi quand la phrase a les mots de deux actions, ou qu'elle est très longue (un texte collé). Une action `risk: 'ask'` demande toujours. Sans modèle, ou s'il tombe en panne, les mots-clés prennent le relais.

Si la consigne ou l'historique contient un texte venu d'ailleurs (page web, mail, fichier), passez `{ untrusted: true }` à `route` : le modèle répond, sans proposer d'action.

**Limites voulues (« dans le doute, on demande »)** : « pas de souci, trie mes mails » ou « n'oublie pas de trier » donnent `ask`. Un mot-clé court est un préfixe large (`'pc'` trouve « pcs ») : terminez-le par `$`.

## English

The model **proposes**, the user's sentence **decides**.

| Step | What happens |
|---|---|
| `command(text)` | exact phrases and patterns, no model |
| `route(text)` | command → model (answer or `ACTION: id`) → keywords if no model |
| `decide(id, text)` | `'run'` only if the user's text has the keywords, no negation, no keyword of another action, and is not very long; else `'ask'`; `null` for an unknown id |
| `prompt(ids?)` | the block to add to your system prompt |
| `parse(reply)` | reads `ACTION: id` (bullets, bold, code tolerated), drops unknown ids |
| `nearest(text, k)` | meaning search with `embed` (e.g. `ollamaEmbedder()`) |

Options of `createRouter`: `actions`, `commands`, `negation` (`'fr'`, `'en'`, both by default, `{ words: [...] }`, a RegExp, a function or `false`), `chat`, `embed`, `shortlist` (send only the k closest actions to the model), `minScore`, `maxRunLength` (default 400), `lang` (`'fr'` or `'en'` prompt).

`route(text, { system, history, untrusted })`: set `untrusted: true` whenever `system` or `history` holds outside text (web page, e-mail, file). The model then only answers.

Commands: exact phrases are compared without case, accents or punctuation; a string alone gets its own text as id. RegExp patterns are tested on the raw text. A command is a click: it skips the negation check, but a `risk: 'ask'` action still returns `decision: 'ask'`.

Keywords: a string matches at the start of a word (`'mail'` → "mails"); end it with `$` for the whole word (`'pc$'`). A RegExp is allowed.

### Why it is safe
- The action receives **the user's sentence**, never text written by the model.
- A model pushed by a web page, an e-mail or a file cannot launch anything: the keywords must be in what the user typed.
- Unknown ids are ignored. `risk: 'ask'` actions never run on the model's choice.
- `<think>…</think>` blocks of reasoning models are ignored.
- Invisible characters and full-width letters cannot hide a negation.
- Clients: no key is logged or put in an error message, no key over plain `http://` to another machine, no redirects, answers capped in size, a timeout always applies.

### Meaning search (optional, local)
```js
import { createRouter, ollamaEmbedder } from 'say2act';
const r = createRouter({ actions, chat, embed: ollamaEmbedder({ model: 'nomic-embed-text' }), shortlist: 8 });
```
`ollama pull nomic-embed-text` once. Vectors of the actions are computed once, in memory.

More in [`examples/`](examples). Tests: `npm test` (no network needed). Node 20.3+.

## License
MIT © Leonel Maken — Softech Labs
