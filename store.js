// store.js: keeps a copy of your data in memory so screens draw instantly.
// One person's logs are tiny (a few thousand rows a year), so loading them all is fine.
import * as db from './db.js';
import { checkBackup, newerRecords, STORE_KEYS } from './backup.js';
import { DEFAULT_LISTS, DEFAULT_TAGS } from './model.js';

const IN_MEMORY = ['events', 'days', 'tags', 'favourites', 'lists', 'experiments']; // photos stay on disk
export const state = { version: 0, settings: {}, ...Object.fromEntries(IN_MEMORY.map(s => [s, []])) };

export async function load() {
  for (const store of IN_MEMORY) state[store] = await db.getAll(store);
  state.settings = (await db.get('meta', 'settings')) ?? { key: 'settings', weightOn: true };
  if (!state.settings.seeded) {
    await db.writeMany({ tags: DEFAULT_TAGS, lists: DEFAULT_LISTS });
    state.settings.seeded = true;
    await db.put('meta', state.settings);
    state.tags = await db.getAll('tags');
    state.lists = await db.getAll('lists');
  }
  state.version++;
}

// Update memory first (so two quick taps both count), then write to disk.
export async function save(store, record) {
  const key = STORE_KEYS[store];
  record.updatedAt = Date.now();
  if (state[store]) {
    const i = state[store].findIndex(r => r[key] === record[key]);
    if (i < 0) state[store].push(record);
    else state[store][i] = record;
  }
  state.version++;
  await db.put(store, record);
  return record;
}
export async function remove(store, id) {
  if (state[store]) state[store] = state[store].filter(r => r[STORE_KEYS[store]] !== id);
  state.version++;
  await db.remove(store, id);
}
export async function saveSettings(changes) {
  Object.assign(state.settings, changes, { updatedAt: Date.now() });
  state.version++;
  await db.put('meta', state.settings);
}

export const dayRecord = key => state.days.find(d => d.dayKey === key) ?? { dayKey: key };
export const saveDay = (key, changes) => save('days', { ...dayRecord(key), ...changes });
export const eventsOn = key => state.events.filter(e => e.dayKey === key).sort((a, b) => a.at - b.at);
const byName = (a, b) => a.name.localeCompare(b.name);
export const activeTags = () => state.tags.filter(t => !t.archived).sort(byName);
export const activeList = type => state.lists.filter(l => l.type === type && !l.archived).sort(byName);
export const newId = () => crypto.randomUUID();

export async function allData() {
  return { ...state, photos: await db.getAll('photos'), meta: [state.settings] };
}

export async function addImported({ days, events, lists }) {
  await db.writeMany({ days, events, lists }); // all or nothing
  await load();
}

export async function restore(file, mode) {
  const data = checkBackup(file);
  if (mode === 'replace') await db.writeMany(data, { wipeFirst: true });
  else {
    const mine = await allData();
    await db.writeMany(Object.fromEntries(Object.entries(STORE_KEYS).map(
      ([store, key]) => [store, newerRecords(mine[store], data[store], key)])));
  }
  await load();
}
