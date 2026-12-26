// How often does the real analysis find a planted link, and how often does it invent one?
// Run with:  node rates.mjs          (takes a few minutes)
import { analyse } from './analysis.js';
import { fakeData } from './fake.js';

const RUNS = Number(process.argv[2] ?? 200);
const effects = [
  { tag: 'onion', outcome: 'discomfort', lag: 0, size: 1 },
  { tag: 'bran', outcome: 'constipation', lag: 2, size: 1 },
];
for (const days of [42, 56, 84]) {
  let invented = 0, found = 0, shown = 0, wrong = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    invented += analyse(fakeData({ days, seed }), { shuffles: 1000 }).findings.length > 0;
    for (const f of analyse(fakeData({ days, seed: seed + 100000, effects }), { shuffles: 1000 }).findings) {
      const real = effects.some(e => `tag-${e.tag}` === f.factorId && e.outcome === f.outcome);
      shown++; found += real; wrong += !real;
    }
  }
  console.log(`${days} days | no-pattern runs showing any link: ${(100 * invented / RUNS).toFixed(0)}% | planted links found: ${(100 * found / (2 * RUNS)).toFixed(0)}% | shown links that were wrong: ${(100 * wrong / Math.max(shown, 1)).toFixed(0)}%`);
}
