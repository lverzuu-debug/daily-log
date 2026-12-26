// health.js: reads the file from Health app > your picture > Export All Health Data.
// A web app is not allowed to talk to Apple Health directly, so this reads Apple's export instead.
import { dayKey, ymd } from './model.js';

const KG = { kg: 1, g: 0.001, lb: 0.45359237, st: 6.35029318 };
const GYM = ['TraditionalStrengthTraining', 'FunctionalStrengthTraining'];

// Apple writes dates as "2026-01-02 07:10:00 +0000".
const when = s => Date.parse(`${s.slice(0, 10)}T${s.slice(11, 19)}${s.slice(20, 23)}:${s.slice(23)}`);

// The export is a .zip. Find export.xml inside it and unpack it as we read,
// because the full file can be hundreds of megabytes.
async function xmlStream(file) {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x50 || head[1] !== 0x4b) return file.stream(); // already plain XML

  const bad = () => new Error('Could not open that zip. In the Files app, tap it to unzip, then choose export.xml.');
  const tailStart = Math.max(0, file.size - 66000);
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--; // "end of zip" marker
  if (end < 0) throw bad();
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), offset = tail.getUint32(end + 16, true);
  if (offset === 0xffffffff) throw bad();

  const list = await file.slice(offset, offset + size).arrayBuffer(), view = new DataView(list);
  let best = null;
  for (let i = 0, p = 0; i < count; i++) {
    const nameLength = view.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(list, p + 46, nameLength));
    const entry = {
      method: view.getUint16(p + 10, true), packed: view.getUint32(p + 20, true),
      size: view.getUint32(p + 24, true), at: view.getUint32(p + 42, true),
    };
    if (name.endsWith('.xml') && !name.endsWith('export_cda.xml') && (!best || entry.size > best.size)) best = entry;
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  if (!best || best.packed === 0xffffffff || best.at === 0xffffffff) throw bad();

  const local = new DataView(await file.slice(best.at, best.at + 30).arrayBuffer());
  const start = best.at + 30 + local.getUint16(26, true) + local.getUint16(28, true);
  const data = file.slice(start, start + best.packed).stream();
  return best.method === 0 ? data : data.pipeThrough(new DecompressionStream('deflate-raw'));
}

// Overlapping sleep records (watch and phone both recording) must not be counted twice.
function hoursCovered(spans) {
  let total = 0, until = -Infinity;
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    if (end > until) { total += end - Math.max(start, until); until = end; }
  }
  return total / 3600e3;
}

// Returns weigh-ins, nights of sleep and workouts on or after `from` ('YYYY-MM-DD').
export async function readHealth(file, from) {
  const weights = new Map(), nights = new Map(), workouts = new Map();

  const handle = (tag, text) => {
    // Most of the file is heart rate and steps: skip those without unpicking them.
    if (tag === 'Record' && !text.includes('IdentifierBodyMass"') && !text.includes('SleepAnalysis"')) return;
    const a = Object.fromEntries([...text.matchAll(/([\w.:-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
    const start = when(a.startDate ?? '');
    if (!Number.isFinite(start)) return;

    if (tag === 'Workout') {
      const type = (a.workoutActivityType ?? '').replace('HKWorkoutActivityType', '') || 'Other';
      const day = dayKey(start);
      if (day < from) return;
      const perMinute = { min: 1, hr: 60, s: 1 / 60 }[a.durationUnit] ?? 1;
      const gym = GYM.includes(type);
      const id = `health-${start}-${type}`; // same workout = same id, so importing twice adds nothing
      workouts.set(id, {
        id, at: start, dayKey: day, minutes: Math.round(Number(a.duration) * perMinute) || undefined,
        exId: type === 'Hockey' ? 'exercise-hockey' : gym ? 'exercise-gym' : `exercise-health-${type.toLowerCase()}`,
        name: gym ? 'Gym' : type.replace(/([a-z])([A-Z])/g, '$1 $2'),
      });
    } else if (a.type === 'HKQuantityTypeIdentifierBodyMass') {
      const day = dayKey(start), kg = Number(a.value) * KG[a.unit];
      if (day < from || !(kg >= 25 && kg <= 250)) return;
      const first = weights.get(day); // keep the first weigh-in of the day
      if (!first || start < first.time) weights.set(day, { time: start, kg: Math.round(kg * 10) / 10 });
    } else if (a.type === 'HKCategoryTypeIdentifierSleepAnalysis' && a.value?.includes('Asleep')) {
      const end = when(a.endDate ?? '');
      const night = ymd(new Date(end + 6 * 3600e3)); // ending 18:00 to 18:00 belongs to the morning you wake
      if (night < from || !(end > start)) return;
      if (!nights.has(night)) nights.set(night, []);
      nights.get(night).push([start, end]);
    }
  };

  const reader = (await xmlStream(file)).pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '', seen = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    seen ||= buffer.includes('<HealthData');
    let used = 0;
    for (const m of buffer.matchAll(/<(Record|Workout)((?:\s+[\w.:-]+="[^"]*")*)\s*\/?>/g)) {
      handle(m[1], m[2]);
      used = m.index + m[0].length;
    }
    // Keep any half-read tag for the next chunk.
    const open = buffer.lastIndexOf('<');
    buffer = buffer.slice(open >= used ? open : used);
  }
  if (!seen) throw new Error('That is not an Apple Health export.');

  return {
    weights: [...weights].map(([day, w]) => ({ dayKey: day, weightKg: w.kg })),
    sleep: [...nights].map(([day, spans]) => ({ dayKey: day, sleepHours: Math.round(hoursCovered(spans) * 2) / 2 }))
      .filter(n => n.sleepHours >= 1 && n.sleepHours <= 16),
    workouts: [...workouts.values()],
  };
}

// Works out what to save. Anything you typed yourself always wins over Apple Health.
export function planImport(found, { days, events, lists }, { weightOn = true, now = Date.now() } = {}) {
  const changed = new Map(), mine = new Map(days.map(d => [d.dayKey, d]));
  const counts = { weights: 0, sleep: 0, workouts: 0 };
  const fill = (items, field, count) => {
    for (const item of items) {
      const day = changed.get(item.dayKey) ?? mine.get(item.dayKey) ?? { dayKey: item.dayKey };
      if (day[field] !== undefined) continue;
      changed.set(item.dayKey, { ...day, [field]: item[field], updatedAt: now });
      counts[count]++;
    }
  };
  if (weightOn) fill(found.weights, 'weightKg', 'weights');
  fill(found.sleep, 'sleepHours', 'sleep');

  const have = new Set(events.map(e => e.id)), types = new Set(lists.map(l => l.id));
  const newEvents = [], newLists = [];
  for (const { name, ...w } of found.workouts) {
    if (have.has(w.id)) continue;
    newEvents.push({ ...w, kind: 'exercise', source: 'health', createdAt: now, updatedAt: now });
    counts.workouts++;
    if (!types.has(w.exId)) {
      types.add(w.exId);
      newLists.push({ id: w.exId, type: 'exercise', name, updatedAt: now });
    }
  }
  return { days: [...changed.values()], events: newEvents, lists: newLists, counts };
}
