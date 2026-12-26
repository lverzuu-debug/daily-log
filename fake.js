// fake.js: made-up data with patterns we choose, to check the analysis tells the truth.
// Used by the tests and by the "see an example" button. Never saved to your database.
import { addDays, atHour, dayKey, DEFAULT_LISTS, DEFAULT_TAGS } from './model.js';
import { random } from './analysis.js';

const RATES = { dairy: 0.65, wheat: 0.6, oats: 0.45, onion: 0.35, garlic: 0.3, beans: 0.2, eggs: 0.35, bran: 0.25, kiwi: 0.3, coffee: 0.4 };

export function fakeData({
  days = 84, seed = 1,
  effects = [],   // {tag, outcome, lag, size}: eating `tag` moves `outcome` by `size`, `lag` days later
  together = [],  // [a, b]: b is eaten on exactly the same days as a
  follows = [],   // {tag, of, often, otherwise}: tag tags along with another food
  end = addDays(dayKey(Date.now()), -1),
} = {}) {
  const rng = random(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
  const names = Object.keys(RATES);
  const eaten = Object.fromEntries(names.map(n => [n, Array.from({ length: days }, () => rng() < RATES[n])]));
  for (const f of follows) eaten[f.tag] = eaten[f.of].map(had => rng() < (had ? f.often : f.otherwise));
  for (const [a, b] of together) eaten[b] = [...eaten[a]];

  const out = {
    events: [], days: [], experiments: [],
    tags: DEFAULT_TAGS.filter(t => names.includes(t.id.slice(4))),
    lists: DEFAULT_LISTS,
  };
  let gutNoise = gauss(), stoolNoise = gauss(); // noise carries over a bit from day to day
  const carry = old => 0.3 * old + Math.sqrt(1 - 0.09) * gauss();
  const clamp = (v, max) => Math.min(max, Math.max(0, Math.round(v)));
  const effect = (outcome, i) => effects.reduce((sum, e) => sum + (e.outcome === outcome && eaten[e.tag][i - e.lag] ? e.size : 0), 0);

  for (let i = 0; i < days; i++) {
    const key = addDays(end, i - days + 1);
    const add = (kind, hour, fields) => out.events.push({
      id: `fake-${out.events.length}`, kind, at: atHour(key, hour), dayKey: key, createdAt: 0, updatedAt: 0, ...fields,
    });
    gutNoise = carry(gutNoise);
    stoolNoise = carry(stoolNoise);
    const tagIds = names.filter(n => eaten[n][i]).map(n => `tag-${n}`);
    add('food', 13, { text: tagIds.map(t => t.slice(4)).join(', '), tagIds });

    const gut = 1.6 + 0.8 * gutNoise + effect('discomfort', i);
    add('symptom', 21, { checkIn: true, bloating: clamp(gut + 0.5 * gauss(), 5), gas: clamp(gut + 0.5 * gauss(), 5), pain: clamp(gut + 0.5 * gauss(), 5) });
    const stool = clamp(1.3 + stoolNoise + effect('constipation', i), 3);
    if (stool < 3) add('bm', 8, { bristol: stool === 0 ? 4 : 2, straining: stool === 2, incomplete: false, blood: false });

    // Only draws random numbers when a test asks for loose poos, so other fake data stays the same.
    if (effects.some(e => e.outcome === 'loose')) {
      const loose = Math.round(effect('loose', i)) + (rng() < 0.2 ? 1 : 0);
      for (let n = 0; n < loose; n++) add('bm', 9 + n, { bristol: 6, straining: false, incomplete: false, blood: false });
    }

    const exercise = [rng() < 0.55 && 'exercise-hockey', rng() < 0.3 && 'exercise-gym'].filter(Boolean);
    out.days.push({
      dayKey: key, checkedInAt: atHour(key, 21), updatedAt: 0, exercise,
      waterGlasses: 3 + Math.floor(rng() * 7), stress: 1 + Math.floor(rng() * 5),
      sleepHours: 6 + Math.floor(rng() * 4), fibre: ['low', 'med', 'high'][Math.floor(rng() * 3)],
      weightKg: Math.round((70 + 0.25 * gauss() + (i && !out.events.some(e => e.kind === 'bm' && e.dayKey === addDays(key, -1)) ? 0.4 : 0)) * 10) / 10,
    });
  }
  return out;
}
