// No model at all: commands + keywords + negation. Run: node examples/offline.mjs
import { createRouter } from '../src/index.mjs';

const router = createRouter({
  actions: [
    { id: 'mails', when: 'sort e-mails', keywords: ['mail', 'inbox', 'newsletter'] },
    { id: 'cleanup', when: 'free disk space', keywords: ['disk', 'space', 'duplicate'] },
  ],
  commands: [{ match: 'help', id: 'help' }],
});

for (const t of ['help', 'please sort my inbox', "don't touch my mail", 'free some disk space', 'hello'])
  console.log(t.padEnd(24), '→', JSON.stringify(await router.route(t)));
