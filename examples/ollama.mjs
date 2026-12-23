// With Ollama on your computer: ollama pull qwen3:4b && ollama pull nomic-embed-text
// Run: node examples/ollama.mjs "peux-tu trier mes mails ?"
import { createRouter, openAICompatible, ollamaEmbedder } from '../src/index.mjs';

const router = createRouter({
  actions: [
    { id: 'mails', when: 'trier ses mails, se désabonner des newsletters', keywords: ['mail', 'courriel', 'newsletter', 'boîte'] },
    { id: 'pc', when: 'faire de la place sur son ordinateur', keywords: ['place', 'disque', 'doublon', 'téléchargement'] },
    { id: 'annuler', when: 'annuler sa dernière action', keywords: ['annule'], risk: 'ask' },
  ],
  chat: openAICompatible({ baseURL: 'http://127.0.0.1:11434/v1', model: 'qwen3:4b' }),
  embed: ollamaEmbedder(),
  shortlist: 2,
});

const t = process.argv[2] || 'peux-tu trier mes mails ?';
console.log(await router.route(t, { system: 'Tu es un assistant. Réponds en français simple.' }));
