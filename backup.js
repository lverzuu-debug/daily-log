// backup.js: turning your data into files and checking files before they go back in.
export const STORE_KEYS = { events: 'id', days: 'dayKey', tags: 'id', favourites: 'id', photos: 'id', lists: 'id', experiments: 'id', meta: 'key' };

export const makeBackup = data => ({
  app: 'daily-log', schemaVersion: 1, exportedAt: new Date().toISOString(),
  ...Object.fromEntries(Object.keys(STORE_KEYS).map(store => [store, data[store] ?? []])),
});

// Never trust a file: check its shape before any of it touches the database.
export function checkBackup(data) {
  const fail = why => { throw new Error(why); };
  if (data?.app !== 'daily-log') fail('This is not a backup from this app.');
  if (data.schemaVersion !== 1) fail('This backup is from a newer version of the app.');
  for (const [store, key] of Object.entries(STORE_KEYS)) {
    if (!Array.isArray(data[store])) fail(`The ${store} list is missing.`);
    if (data[store].some(r => typeof r?.[key] !== 'string')) fail(`A record in ${store} has no ${key}.`);
  }
  const isDay = k => /^\d{4}-\d{2}-\d{2}$/.test(k);
  if (data.events.some(e => !['food', 'bm', 'symptom', 'med', 'exercise'].includes(e.kind) || !Number.isFinite(e.at) || !isDay(e.dayKey))) fail('An entry is damaged.');
  if (data.days.some(d => !isDay(d.dayKey))) fail('A day record is damaged.');
  if (data.photos.some(p => !String(p.dataUrl).startsWith('data:image/'))) fail('A photo is damaged.');
  return data;
}

// Restoring on top of existing data: add what's missing, and let the newer edit win.
export function newerRecords(existing, incoming, key) {
  const mine = new Map(existing.map(r => [r[key], r]));
  return incoming.filter(r => !mine.has(r[key]) || (r.updatedAt ?? 0) > (mine.get(r[key]).updatedAt ?? 0));
}

function cell(value) {
  if (value === undefined || value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@]/.test(text)) text = `'${text}`; // stop Excel running it as a formula
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
const toCSV = (header, rows) => [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n');

export function eventsCSV(events, tags, lists) {
  const tagName = new Map(tags.map(t => [t.id, t.name])), listName = new Map(lists.map(l => [l.id, l.name]));
  return toCSV(
    ['day', 'time', 'type', 'food', 'tags', 'bristol', 'straining', 'incomplete', 'blood', 'bloating', 'gas', 'pain', 'medication', 'amount', 'unit', 'exercise', 'minutes', 'effort', 'note'],
    [...events].sort((a, b) => a.at - b.at).map(e => [
      e.dayKey, new Date(e.at).toTimeString().slice(0, 5), e.kind === 'bm' ? 'poo' : e.kind, e.text,
      e.tagIds?.map(id => tagName.get(id) ?? id).join('; '), e.bristol, e.straining, e.incomplete, e.blood,
      e.bloating, e.gas, e.pain, e.medId && (listName.get(e.medId) ?? e.medId), e.amount, e.unit,
      e.exId && (listName.get(e.exId) ?? e.exId), e.minutes, e.effort, e.note,
    ]));
}
export function daysCSV(days, lists) {
  const listName = new Map(lists.map(l => [l.id, l.name]));
  return toCSV(
    ['day', 'checked_in', 'weight_kg', 'sleep_hours', 'water_glasses', 'fibre', 'stress', 'exercise', 'unusual_day'],
    [...days].sort((a, b) => a.dayKey.localeCompare(b.dayKey)).map(d => [
      d.dayKey, d.checkedInAt ? 'yes' : 'no', d.weightKg, d.sleepHours, d.waterGlasses, d.fibre, d.stress,
      d.exercise?.map(id => listName.get(id) ?? id).join('; '), d.unusual,
    ]));
}
