// analysis.js: all the statistics. Pure functions only, so the same code runs
// on your phone and in the tests on a laptop.
import { addDays, daysBetween, isWeekend } from './model.js';

export const RULES = {
  minDays: 42,     // show no findings before this many checked-in days
  minGroup: 8,     // need this many days WITH and WITHOUT the thing
  shuffles: 5000,  // random shuffles per test
  q: 0.10,         // false discovery rate
  minGap: 0.5,     // ignore gaps too small to notice, in score points
  mediumDays: 56,
  highDays: 84,
  strictQ: 0.05,   // needed for Medium or High
};
export const OUTCOMES = {
  discomfort: { label: 'discomfort', max: 5 },
  constipation: { label: 'constipation', max: 3 },
  loose: { label: 'loose poos', max: 3 },
};
// How many days before the outcome to look. 0 = same day.
// Loose poos skip the same day by default: what you eat after a bad morning can't have caused it.
export const DEFAULT_WINDOWS = { discomfort: [0, 1], constipation: [1, 2, 3], loose: [1, 2] };

const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
const median = list => {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---------- 1. Raw entries -> one row per day ----------

// 0-5: the day's worst bloating, gas and pain, averaged.
export function discomfortScore(events) {
  const worst = [];
  for (const name of ['bloating', 'gas', 'pain']) {
    const values = events.filter(e => e.kind === 'symptom' && Number.isFinite(e[name])).map(e => e[name]);
    if (values.length) worst.push(Math.max(...values));
  }
  return worst.length ? mean(worst) : NaN;
}

// 0-3: no poo = 3, otherwise a point each for hard stool, straining, incomplete.
export function constipationScore(events) {
  const poos = events.filter(e => e.kind === 'bm');
  if (!poos.length) return 3;
  return mean(poos.map(p => (p.bristol <= 2) + Boolean(p.straining) + Boolean(p.incomplete)));
}

// 0-3: how many mushy or watery poos (types 6 and 7), counted up to 3.
export function looseScore(events) {
  return Math.min(3, events.filter(e => e.kind === 'bm' && e.bristol >= 6).length);
}

// Each "factor" is a column with one value per day: 1 = yes, 0 = no, -1 = not logged.
export function buildDataset({ events = [], days = [], tags = [], lists = [] }) {
  const complete = days.filter(d => d.checkedInAt).map(d => d.dayKey).sort();
  const dates = [];
  if (complete.length) {
    for (let k = complete[0]; k <= complete.at(-1); k = addDays(k, 1)) dates.push(k);
  }
  const dayOf = new Map(days.map(d => [d.dayKey, d]));
  const eventsOf = new Map(dates.map(k => [k, []]));
  for (const e of events) eventsOf.get(e.dayKey)?.push(e);
  const done = dates.map(k => Boolean(dayOf.get(k)?.checkedInAt));
  // "Unusual" days (ill, travelling) are never scored, but what you ate on them still happened.
  const counts = dates.map((k, i) => done[i] && !dayOf.get(k).unusual);

  const outcomes = {
    discomfort: dates.map((k, i) => (counts[i] ? discomfortScore(eventsOf.get(k)) : NaN)),
    constipation: dates.map((k, i) => (counts[i] ? constipationScore(eventsOf.get(k)) : NaN)),
    loose: dates.map((k, i) => (counts[i] ? looseScore(eventsOf.get(k)) : NaN)),
  };

  const column = value => Int8Array.from(dates, (k, i) => {
    const v = value(k, i);
    return v === null ? -1 : v ? 1 : 0;
  });
  const factors = [];

  for (const t of tags.filter(t => !t.archived)) {
    const ate = (k, latest) => eventsOf.get(k).some(e => e.kind === 'food' && e.tagIds?.includes(t.id) && e.at <= latest);
    factors.push({
      id: t.id, name: t.name, kind: 'food', isGroup: Boolean(t.isGroup),
      x: column((k, i) => (done[i] ? ate(k, Infinity) : null)),
      // Same-day comparisons only count food eaten before that day's check-in.
      sameDay: column((k, i) => (done[i] ? ate(k, dayOf.get(k).checkedInAt) : null)),
    });
  }
  for (const med of lists.filter(l => l.type === 'med')) {
    const took = k => eventsOf.get(k).some(e => e.kind === 'med' && e.medId === med.id);
    factors.push({ id: med.id, name: med.name, kind: 'med', x: column((k, i) => (done[i] ? took(k) : null)) });
  }

  const habit = (id, name, kind, field, test) => factors.push({
    id, name, kind,
    x: column((k, i) => {
      const value = dayOf.get(k)?.[field];
      if (value === undefined || (kind !== 'sleep' && !done[i])) return null;
      return test(value);
    }),
  });
  // Numbers are split at YOUR median, so "high" means high for you.
  const split = (id, kind, field, label) => {
    const values = days.filter(d => Number.isFinite(d[field])).map(d => d[field]);
    if (!values.length) return;
    const m = median(values);
    habit(id, label(m), kind, field, v => v > m);
  };
  split('water', 'habit', 'waterGlasses', m => `more than ${m} glasses of water`);
  split('stress', 'habit', 'stress', m => `stress above ${m}`);
  split('sleep', 'sleep', 'sleepHours', m => `more than ${m} hours of sleep`);
  habit('fibre', 'a high-fibre day', 'habit', 'fibre', v => v === 'high');
  // Exercise counts if you logged it as an entry OR ticked it at check-in.
  for (const ex of lists.filter(l => l.type === 'exercise')) {
    factors.push({
      id: ex.id, name: ex.name, kind: 'exercise',
      x: column((k, i) => {
        if (!done[i]) return null;
        if (eventsOf.get(k).some(e => e.kind === 'exercise' && e.exId === ex.id)) return true;
        const ticked = dayOf.get(k).exercise;
        return ticked === undefined ? null : ticked.includes(ex.id);
      }),
    });
  }
  return { dates, done, outcomes, factors, completeDays: counts.filter(Boolean).length };
}

// ---------- 2. Compare days with vs without ----------

// Habits and medication never come from the outcome day itself: symptoms can
// cause them (you drink more BECAUSE you are blocked). Sleep is last night's, so it can.
function lagsFor(factor, outcome, windows) {
  const lags = windows[outcome];
  return factor.kind === 'food' || factor.kind === 'sleep' ? lags : lags.filter(l => l > 0);
}
const columnFor = (factor, lag) => (lag === 0 && factor.sameDay ? factor.sameDay : factor.x);

// The pairs (day the factor happened, outcome `lag` days later) where both are known.
function prepare(factor, y, lag) {
  const col = columnFor(factor, lag), from = [], value = [];
  for (let i = lag; i < y.length; i++) {
    if (!Number.isNaN(y[i]) && col[i - lag] >= 0) { from.push(i - lag); value.push(y[i]); }
  }
  let sum = 0, squares = 0;
  for (const v of value) { sum += v; squares += v * v; }
  return { lag, from: Int32Array.from(from), y: Float64Array.from(value), n: value.length, sum, squares };
}

// Welch's t = gap between two averages / how noisy that gap is.
function measure(p, col) {
  let n1 = 0, s1 = 0, q1 = 0;
  for (let k = 0; k < p.n; k++) {
    if (col[p.from[k]] === 1) { const v = p.y[k]; n1++; s1 += v; q1 += v * v; }
  }
  const n0 = p.n - n1, m1 = s1 / n1, m0 = (p.sum - s1) / n0;
  const ok = n1 >= RULES.minGroup && n0 >= RULES.minGroup;
  let t = 0;
  if (ok) {
    const v1 = (q1 - n1 * m1 * m1) / (n1 - 1);
    const v0 = (p.squares - q1 - n0 * m0 * m0) / (n0 - 1);
    t = (m1 - m0) / Math.sqrt(Math.max(v1 / n1 + v0 / n0, 1e-9));
  }
  return { lag: p.lag, ok, t, n1, n0, with: m1, without: m0 };
}

// A small seeded random generator: same data in, same answer out.
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = text => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

// Permutation test: if the factor did nothing, it shouldn't matter WHICH days had it.
// Shuffle the days (only within each week, so one bad week can't fake a link) and
// count how often luck produces a gap at least as big as the real one.
function testFactor(factor, data, windows, shuffles) {
  const x = factor.x.slice(), sameDay = factor.sameDay?.slice();
  const copy = { ...factor, x, sameDay };
  const tests = [];
  let mostWith = 0;
  for (const outcome of Object.keys(OUTCOMES)) {
    const prepared = lagsFor(factor, outcome, windows).map(lag => prepare(copy, data.outcomes[outcome], lag));
    let best = null;
    for (const p of prepared) {
      const r = measure(p, columnFor(copy, p.lag));
      mostWith = Math.max(mostWith, r.n1);
      if (r.ok && (!best || Math.abs(r.t) > Math.abs(best.t))) best = r;
    }
    if (best) tests.push({ factor, outcome, best, prepared, hits: 0 });
  }

  const blocks = [];
  for (let start = 0; start < x.length; start += 7) {
    const known = [];
    for (let i = start; i < Math.min(start + 7, x.length); i++) if (x[i] >= 0) known.push(i);
    if (known.length > 1) blocks.push(known);
  }
  const rng = random(hash(factor.id));
  for (let s = 0; s < (tests.length ? shuffles : 0); s++) {
    for (const block of blocks) {                 // Fisher-Yates shuffle inside the week
      for (let k = block.length - 1; k > 0; k--) {
        const a = block[k], b = block[Math.floor(rng() * (k + 1))];
        [x[a], x[b]] = [x[b], x[a]];
        if (sameDay) [sameDay[a], sameDay[b]] = [sameDay[b], sameDay[a]];
      }
    }
    for (const test of tests) {
      // The shuffled data also gets to pick its best window, so choosing one is paid for.
      let biggest = 0;
      for (const p of test.prepared) biggest = Math.max(biggest, Math.abs(measure(p, columnFor(copy, p.lag)).t));
      if (biggest >= Math.abs(test.best.t) - 1e-9) test.hits++;
    }
  }
  return { tests: tests.map(t => ({ factor, outcome: t.outcome, ...t.best, p: (1 + t.hits) / (1 + shuffles) })), mostWith };
}

// ---------- 3. Correct for testing many things at once ----------

// Benjamini-Hochberg. Returns a "q value" for each p value.
export function benjaminiHochberg(p) {
  const order = p.map((_, i) => i).sort((a, b) => p[a] - p[b]);
  const q = new Array(p.length);
  let running = 1;
  for (let rank = p.length; rank >= 1; rank--) {
    const i = order[rank - 1];
    running = Math.min(running, (p[i] * p.length) / rank);
    q[i] = running;
  }
  return q;
}

// ---------- 4. Try to explain the finding away ----------

// For anything that travels with the factor, compare with/without INSIDE the days that
// had it and INSIDE the days that didn't. If the gap mostly vanishes, it was a passenger.
function companions(finding, data) {
  const { factor, lag, outcome } = finding, gap = finding.with - finding.without;
  const y = data.outcomes[outcome], X = columnFor(factor, lag);
  const weekend = { id: 'weekend', name: 'weekends', kind: 'weekend', x: Int8Array.from(data.dates, k => (isWeekend(k) ? 1 : 0)) };
  const inseparable = [];
  let worst = null;
  for (const other of [...data.factors, weekend]) {
    if (other.id === factor.id) continue;
    const otherLag = ['habit', 'med', 'exercise'].includes(other.kind) ? Math.max(lag, 1) : lag;
    const Z = columnFor(other, otherLag);
    const cell = [0, 1].map(() => [0, 1].map(() => ({ n: 0, sum: 0 }))); // cell[z][x]
    for (let i = Math.max(lag, otherLag); i < y.length; i++) {
      const xv = X[i - lag], zv = Z[i - otherLag];
      if (Number.isNaN(y[i]) || xv < 0 || zv < 0) continue;
      cell[zv][xv].n++;
      cell[zv][xv].sum += y[i];
    }
    const with1 = cell[0][1].n + cell[1][1].n, with0 = cell[0][0].n + cell[1][0].n;
    if (!with1 || !with0 || Math.abs(cell[1][1].n / with1 - cell[1][0].n / with0) < 0.25) continue;
    const both = cell[1][1].n, either = both + cell[0][1].n + cell[1][0].n;
    let weight = 0, total = 0;
    for (const [without, having] of cell) {
      if (having.n < 3 || without.n < 3) continue;
      const w = (having.n * without.n) / (having.n + without.n);
      weight += w;
      total += w * (having.sum / having.n - without.sum / without.n);
    }
    if (!weight || (either && both / either >= 0.8)) { inseparable.push({ id: other.id, name: other.name }); continue; }
    const remaining = total / weight / gap; // 1 = unchanged, 0 = fully explained
    if (remaining < 0.5 && (!worst || remaining < worst.remaining)) worst = { id: other.id, name: other.name, remaining };
  }
  return { inseparable, explainedBy: worst && { id: worst.id, name: worst.name } };
}

function sameDirectionInBothHalves(finding, data) {
  const p = prepare(finding.factor, data.outcomes[finding.outcome], finding.lag);
  const col = columnFor(finding.factor, finding.lag), half = Math.floor(p.n / 2);
  return [[0, half], [half, p.n]].every(([from, to]) => {
    const group = [[], []];
    for (let k = from; k < to; k++) group[col[p.from[k]]].push(p.y[k]);
    if (group[0].length < 3 || group[1].length < 3) return false;
    return Math.sign(mean(group[1]) - mean(group[0])) === Math.sign(finding.with - finding.without);
  });
}

export const LEVELS = ['Low', 'Medium', 'High', 'Tested'];

export function analyse(input, { shuffles = RULES.shuffles, windows: chosen } = {}) {
  const windows = { ...DEFAULT_WINDOWS, ...chosen };
  const data = buildDataset(input);
  const result = { completeDays: data.completeDays, findings: [], tested: 0, notEnough: [], suggestion: null };
  if (data.completeDays < RULES.minDays) return result;

  const tests = [];
  for (const factor of data.factors) {
    const r = testFactor(factor, data, windows, shuffles);
    tests.push(...r.tests);
    if (!r.tests.length && r.mostWith > 0) result.notEnough.push({ name: factor.name, with: r.mostWith });
  }
  result.tested = tests.length;
  const q = benjaminiHochberg(tests.map(t => t.p));
  const passed = tests.map((t, i) => ({ ...t, q: q[i], gap: t.with - t.without }))
    .filter(t => t.q <= RULES.q && Math.abs(t.gap) >= RULES.minGap);

  const held = (input.experiments ?? []).filter(e => e.result?.verdict === 'held');
  const findings = passed.map(f => {
    const { inseparable, explainedBy } = companions(f, data);
    const clean = !explainedBy && !inseparable.length;
    let level = 'Low';
    // Tested on fake data: links with q up to 0.05 were wrong about 1 time in 20,
    // links between 0.05 and 0.10 were wrong 1 time in 3 or worse. So those stay Low.
    if (clean && data.completeDays >= RULES.mediumDays && f.q <= RULES.strictQ) {
      level = 'Medium';
      if (data.completeDays >= RULES.highDays && sameDirectionInBothHalves(f, data)) level = 'High';
    }
    if (held.some(e => e.factorId === f.factor.id && e.outcome === f.outcome)) level = 'Tested';
    const { factor } = f;
    return {
      factorId: factor.id, name: factor.name, kind: factor.kind, outcome: f.outcome, lag: f.lag,
      gap: f.gap, with: f.with, without: f.without, n1: f.n1, n0: f.n0, p: f.p, q: f.q,
      level, inseparable, explainedBy,
      // Only single foods, water, fibre and sleep are safe and practical to test.
      testable: (factor.kind === 'food' && !factor.isGroup) || ['water', 'fibre', 'sleep'].includes(factor.id),
      isGroup: Boolean(factor.isGroup),
    };
  });

  const strength = f => Math.abs(f.gap) / OUTCOMES[f.outcome].max;
  findings.sort((a, b) => Boolean(a.explainedBy) - Boolean(b.explainedBy)
    || LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) || strength(b) - strength(a));
  // Two things that are never apart get one card, not two.
  result.findings = findings.filter((f, i) => !findings.slice(0, i).some(earlier =>
    earlier.outcome === f.outcome && earlier.inseparable.some(o => o.id === f.factorId)));

  const tried = new Set((input.experiments ?? []).map(e => `${e.factorId}|${e.outcome}`));
  result.suggestion = result.findings
    .filter(f => f.testable && !f.explainedBy && !f.inseparable.length && !tried.has(`${f.factorId}|${f.outcome}`))
    // Strongest first; a habit beats a food on a tie, because habits are safer to change.
    .sort((a, b) => LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level)
      || strength(b) - strength(a) || (b.kind !== 'food') - (a.kind !== 'food'))[0] ?? null;
  return result;
}

// ---------- 5. One-change-at-a-time tests ----------

// Three pairs of weeks. Which one comes first in each pair is a coin flip.
export function makeSchedule(startKey, rng = Math.random) {
  const order = [];
  for (let pair = 0; pair < 3; pair++) {
    const first = rng() < 0.5;
    order.push(first, !first);
  }
  return order.map((on, i) => ({ start: addDays(startKey, i * 7), on }));
}

export function experimentDay(experiment, key) {
  const offset = daysBetween(experiment.weeks[0].start, key);
  if (offset < 0) return { phase: 'before' };
  if (offset >= 42) return { phase: 'finished' };
  const week = Math.floor(offset / 7);
  // The first 3 days of each week are ignored while last week clears your gut.
  return { phase: 'running', week: week + 1, on: experiment.weeks[week].on, ignored: offset % 7 < 3 };
}

export function evaluateExperiment(experiment, input) {
  const data = buildDataset(input);
  const factor = data.factors.find(f => f.id === experiment.factorId);
  const on = [], off = [];
  let followed = 0;
  data.dates.forEach((key, i) => {
    const day = experimentDay(experiment, key);
    const y = data.outcomes[experiment.outcome][i];
    if (day.phase !== 'running' || day.ignored || Number.isNaN(y)) return;
    (day.on ? on : off).push(y);
    if (factor?.x[i] === Number(day.on)) followed++;
  });
  const result = { nOn: on.length, nOff: off.length, followed: factor && on.length + off.length ? followed / (on.length + off.length) : null };
  if (on.length < 6 || off.length < 6) return { ...result, verdict: 'short' };
  result.on = mean(on);
  result.off = mean(off);
  result.gap = result.on - result.off;
  result.verdict = Math.sign(result.gap) === experiment.direction && Math.abs(result.gap) >= RULES.minGap ? 'held' : 'not held';
  return result;
}

// ---------- 6. Weight ----------

// 7-day rolling average, only where at least 4 of the 7 days have a weigh-in.
export function weightTrend(days) {
  const weights = new Map(days.filter(d => Number.isFinite(d.weightKg)).map(d => [d.dayKey, d.weightKg]));
  const keys = [...weights.keys()].sort(), trend = [];
  for (let k = keys[0]; keys.length && k <= keys.at(-1); k = addDays(k, 1)) {
    const window = [0, 1, 2, 3, 4, 5, 6].map(back => weights.get(addDays(k, -back))).filter(Number.isFinite);
    if (window.length >= 4) trend.push({ dayKey: k, average: mean(window) });
  }
  return trend;
}

// How far is a morning weigh-in from your average, after a day with a poo vs without?
export function weightAfterPoo(days, events) {
  const average = new Map(weightTrend(days).map(p => [p.dayKey, p.average]));
  const checkedIn = new Set(days.filter(d => d.checkedInAt).map(d => d.dayKey));
  const went = new Set(events.filter(e => e.kind === 'bm').map(e => e.dayKey));
  const after = [], none = [];
  for (const d of days) {
    const before = addDays(d.dayKey, -1);
    if (!Number.isFinite(d.weightKg) || !average.has(d.dayKey) || !checkedIn.has(before)) continue;
    (went.has(before) ? after : none).push(d.weightKg - average.get(d.dayKey));
  }
  if (after.length < 5 || none.length < 5) return null;
  return { after: mean(after), nAfter: after.length, none: mean(none), nNone: none.length };
}
