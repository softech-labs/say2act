// Any OpenAI-compatible service. The key comes from the environment, never from the code.
// Run: OPENROUTER_API_KEY=... node examples/openrouter.mjs "sort my inbox"
import { createRouter, openAICompatible } from '../src/index.mjs';

const router = createRouter({
  lang: 'en',
  actions: [{ id: 'mails', when: 'sort e-mails', keywords: ['mail', 'inbox'] }],
  chat: openAICompatible({ baseURL: 'https://openrouter.ai/api/v1', model: process.env.MODEL || 'google/gemma-3-27b-it:free', apiKey: process.env.OPENROUTER_API_KEY }),
});
console.log(await router.route(process.argv[2] || 'sort my inbox'));
