// Run with:  node --test tests.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, benjaminiHochberg, buildDataset, constipationScore, discomfortScore, looseScore, evaluateExperiment, experimentDay, makeSchedule, weightTrend } from './analysis.js';
import { fakeData } from './fake.js';
import { addDays, dayKey, DEFAULT_TAGS, dose, suggestTags } from './model.js';
import { planImport, readHealth } from './health.js';
import { checkBackup, eventsCSV, makeBackup, newerRecords } from './backup.js';

const opts = { shuffles: 1000 };
const has = (r, factorId, outcome) => r.findings.find(f => f.factorId === factorId && f.outcome === outcome);

test('a day starts at 04:00', () => {
  assert.equal(dayKey(new Date(2026, 11, 27, 1, 30).getTime()), '2026-12-26');
  assert.equal(dayKey(new Date(2026, 11, 27, 4, 0).getTime()), '2026-12-27');
});

test('scores', () => {
  assert.equal(constipationScore([]), 3);
  assert.equal(constipationScore([{ kind: 'bm', bristol: 1, straining: true, incomplete: false }]), 2);
  assert.equal(discomfortScore([{ kind: 'symptom', bloating: 4 }, { kind: 'symptom', bloating: 1, gas: 2, pain: 0 }]), 2);
});

test('days without a check-in are unknown, not zero', () => {
  const data = fakeData({ days: 10 });
  delete data.days[4].checkedInAt;
  const set = buildDataset(data);
  assert.equal(set.completeDays, 9);
  assert.ok(Number.isNaN(set.outcomes.constipation[4]));
  assert.ok(set.factors.every(f => f.kind === 'sleep' || f.x[4] === -1));
});

test('tags are matched as whole words', () => {
  assert.deepEqual(suggestTags('Porridge with milk', DEFAULT_TAGS), ['tag-dairy', 'tag-oats']);
  assert.deepEqual(suggestTags('pineapple', DEFAULT_TAGS), []);
});

test('Benjamini-Hochberg matches a worked example', () => {
  const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.5]);
  assert.deepEqual(q.map(v => +v.toFixed(3)), [0.04, 0.053, 0.053, 0.5]);
});

test('nothing is shown before 42 days', () => {
  const data = fakeData({ days: 41, effects: [{ tag: 'onion', outcome: 'discomfort', lag: 0, size: 3 }] });
  assert.equal(analyse(data, opts).findings.length, 0);
});

test('finds a planted same-day link', () => {
  const data = fakeData({ days: 84, seed: 3, effects: [{ tag: 'onion', outcome: 'discomfort', lag: 0, size: 1.5 }] });
  const f = has(analyse(data, opts), 'tag-onion', 'discomfort');
  assert.ok(f, 'onion link missing');
  assert.equal(f.lag, 0);
  assert.ok(f.gap > 0.9);
});

test('finds a planted link two days later', () => {
  const data = fakeData({ days: 84, seed: 5, effects: [{ tag: 'bran', outcome: 'constipation', lag: 2, size: 1.5 }] });
  const f = has(analyse(data, opts), 'tag-bran', 'constipation');
  assert.ok(f, 'bran link missing');
  assert.equal(f.lag, 2);
});

test('does not invent links in data with no pattern', () => {
  let runsWithAFinding = 0;
  for (let seed = 100; seed < 140; seed++) runsWithAFinding += analyse(fakeData({ seed }), opts).findings.length > 0;
  assert.ok(runsWithAFinding <= 8, `${runsWithAFinding} of 40 empty datasets showed a link`);
});

test('foods always eaten together are reported as inseparable', () => {
  const data = fakeData({ days: 84, seed: 3, together: [['onion', 'garlic']], effects: [{ tag: 'onion', outcome: 'discomfort', lag: 0, size: 1.5 }] });
  const cards = analyse(data, opts).findings.filter(f => f.outcome === 'discomfort' && ['tag-onion', 'tag-garlic'].includes(f.factorId));
  assert.equal(cards.length, 1, 'should be one combined card');
  assert.ok(cards[0].inseparable.length);
  assert.equal(cards[0].level, 'Low');
});

test('a food that only tags along is flagged, the real one is not', () => {
  const data = fakeData({
    days: 112, seed: 7,
    follows: [{ tag: 'eggs', of: 'onion', often: 0.85, otherwise: 0.15 }],
    effects: [{ tag: 'onion', outcome: 'discomfort', lag: 0, size: 1.8 }],
  });
  const r = analyse(data, opts);
  const onion = has(r, 'tag-onion', 'discomfort'), eggs = has(r, 'tag-eggs', 'discomfort');
  assert.ok(onion && !onion.explainedBy);
  assert.ok(!eggs || eggs.explainedBy?.id === 'tag-onion');
});

test('experiments: balanced schedule, washout, verdict', () => {
  const data = fakeData({ days: 84, seed: 9, end: '2026-12-20' });
  const experiment = { factorId: 'tag-onion', outcome: 'discomfort', direction: 1, weeks: makeSchedule(addDays('2026-12-20', -41), () => 0.2) };
  assert.equal(experiment.weeks.filter(w => w.on).length, 3);
  assert.equal(experimentDay(experiment, experiment.weeks[0].start).ignored, true);
  // Make the food log follow the plan, with onion really causing discomfort.
  for (const e of data.events) {
    const day = experimentDay(experiment, e.dayKey);
    if (day.phase !== 'running') continue;
    if (e.kind === 'food') e.tagIds = day.on ? [...new Set([...e.tagIds, 'tag-onion'])] : e.tagIds.filter(t => t !== 'tag-onion');
    if (e.kind === 'symptom') Object.assign(e, day.on ? { bloating: 4, gas: 3, pain: 3 } : { bloating: 1, gas: 1, pain: 1 });
  }
  const result = evaluateExperiment(experiment, data);
  assert.equal(result.verdict, 'held');
  assert.equal(result.nOn, 12);
  assert.equal(result.followed, 1);
});

test('weight average needs 4 of 7 days', () => {
  const days = [1, 2, 3, 4].map(n => ({ dayKey: `2026-12-0${n}`, weightKg: 69 + n }));
  assert.deepEqual(weightTrend(days), [{ dayKey: '2026-12-04', average: 71.5 }]);
});

test('backup round trip and CSV escaping', () => {
  const data = fakeData({ days: 3 });
  const file = JSON.parse(JSON.stringify(makeBackup(data)));
  assert.equal(checkBackup(file).events.length, data.events.length);
  assert.throws(() => checkBackup({ app: 'something else' }));
  assert.throws(() => checkBackup({ ...file, events: [{ id: 'x' }] }));
  const csv = eventsCSV([{ kind: 'food', at: 0, dayKey: '2026-01-01', text: '=SUM(A1), "pie"', tagIds: [] }], [], []);
  assert.ok(csv.includes('"\'=SUM(A1), ""pie"""'));
});

test('unusual days are left out of the scores', () => {
  const data = fakeData({ days: 45 });
  for (const d of data.days.slice(0, 5)) d.unusual = true;
  assert.equal(analyse(data, opts).completeDays, 40);
});

test('merge keeps the newer edit', () => {
  const mine = [{ id: 'a', updatedAt: 5 }, { id: 'b', updatedAt: 1 }];
  const file = [{ id: 'a', updatedAt: 2 }, { id: 'b', updatedAt: 9 }, { id: 'c', updatedAt: 0 }];
  assert.deepEqual(newerRecords(mine, file, 'id').map(r => r.id), ['b', 'c']);
});

test('Medium and High are only given to strong results', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const data = fakeData({ days: 84, seed, effects: [{ tag: 'onion', outcome: 'discomfort', lag: 0, size: 1 }] });
    for (const f of analyse(data, opts).findings) if (f.level !== 'Low') assert.ok(f.q <= 0.05);
  }
});

const record = (type, start, end, value, unit) =>
  ` <Record type="${type}" sourceName="Lucas’s iPhone" ${unit ? `unit="${unit}" ` : ''}creationDate="${start}" startDate="${start}" endDate="${end}" value="${value}"/>`;
const night = (start, end, value = 'HKCategoryValueSleepAnalysisAsleepCore') => record('HKCategoryTypeIdentifierSleepAnalysis', start, end, value);
const weigh = (start, value, unit = 'kg') => record('HKQuantityTypeIdentifierBodyMass', start, start, value, unit);
export const EXPORT = `<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_GB">
${weigh('2025-12-30 07:00:00 +0000', 66)}
${weigh('2026-01-02 07:00:00 +0000', 68.4)}
${weigh('2026-01-02 19:00:00 +0000', 69.9)}
${weigh('2026-01-03 07:00:00 +0000', 150, 'lb')}
${record('HKQuantityTypeIdentifierLeanBodyMass', '2026-01-04 07:00:00 +0000', '2026-01-04 07:00:00 +0000', 55, 'kg')}
${record('HKQuantityTypeIdentifierHeartRate', '2026-01-04 07:00:00 +0000', '2026-01-04 07:00:00 +0000', 60, 'count/min')}
${night('2026-01-01 23:00:00 +0000', '2026-01-02 03:00:00 +0000')}
${night('2026-01-02 01:00:00 +0000', '2026-01-02 07:00:00 +0000')}
${night('2026-01-01 22:00:00 +0000', '2026-01-02 09:00:00 +0000', 'HKCategoryValueSleepAnalysisInBed')}
 <Workout workoutActivityType="HKWorkoutActivityTypeHockey" duration="61.6" durationUnit="min" startDate="2026-01-02 18:00:00 +0000" endDate="2026-01-02 19:01:00 +0000">
  <MetadataEntry key="HKIndoorWorkout" value="1"/>
 </Workout>
 <Workout workoutActivityType="HKWorkoutActivityTypeDownhillSkiing" duration="2" durationUnit="hr" startDate="2026-02-14 10:00:00 +0000" endDate="2026-02-14 12:00:00 +0000"/>
</HealthData>`;

test('Apple Health: reads weight, sleep and workouts from 1 January', async () => {
  const found = await readHealth(new Blob([EXPORT]), '2026-01-01');
  assert.deepEqual(found.weights, [{ dayKey: '2026-01-02', weightKg: 68.4 }, { dayKey: '2026-01-03', weightKg: 68 }]);
  assert.deepEqual(found.sleep, [{ dayKey: '2026-01-02', sleepHours: 8 }]);
  assert.deepEqual(found.workouts.map(w => [w.name, w.exId, w.minutes]),
    [['Hockey', 'exercise-hockey', 62], ['Downhill Skiing', 'exercise-health-downhillskiing', 120]]);
  await assert.rejects(readHealth(new Blob(['<html></html>']), '2026-01-01'), /not an Apple Health export/);
});

test('Apple Health: never overwrites what you typed, and importing twice adds nothing', async () => {
  const found = await readHealth(new Blob([EXPORT]), '2026-01-01');
  const mine = { days: [{ dayKey: '2026-01-02', weightKg: 70 }], events: [], lists: [{ id: 'exercise-hockey' }] };
  const first = planImport(found, mine);
  assert.deepEqual(first.counts, { weights: 1, sleep: 1, workouts: 2 });
  assert.equal(first.days.find(d => d.dayKey === '2026-01-02').weightKg, 70);
  assert.deepEqual(first.lists.map(l => l.name), ['Downhill Skiing']);
  const again = planImport(found, { days: first.days.concat(), events: first.events, lists: mine.lists.concat(first.lists) });
  assert.deepEqual(again.counts, { weights: 0, sleep: 0, workouts: 0 });
  assert.equal(planImport(found, mine, { weightOn: false }).counts.weights, 0);
});

test('a logged workout counts even if not ticked at check-in', () => {
  const data = fakeData({ days: 5 });
  delete data.days[2].exercise;
  data.events.push({ id: 'x', kind: 'exercise', exId: 'exercise-gym', at: 0, dayKey: data.days[2].dayKey });
  assert.equal(buildDataset(data).factors.find(f => f.id === 'exercise-gym').x[2], 1);
});

test('doses read naturally', () => {
  assert.equal(dose({ amount: 2, unit: 'sachet' }), '2 sachets');
  assert.equal(dose({ amount: 5, unit: 'ml' }), '5 ml');
});

test('loose poos: only types 6 and 7 count, capped at 3', () => {
  const poo = bristol => ({ kind: 'bm', bristol });
  assert.equal(looseScore([]), 0);
  assert.equal(looseScore([poo(5), poo(6), poo(7)]), 2);
  assert.equal(looseScore([6, 6, 7, 7, 6].map(poo)), 3);
});

test('finds a food that causes loose poos, and does not call it less constipation only', () => {
  const data = fakeData({ days: 84, seed: 4, effects: [{ tag: 'onion', outcome: 'loose', lag: 1, size: 1.6 }] });
  const f = has(analyse(data, opts), 'tag-onion', 'loose');
  assert.ok(f && f.gap > 0 && f.lag === 1, JSON.stringify(f));
});
