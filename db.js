// db.js: the only file that talks to IndexedDB, the database built into the browser.
import { STORE_KEYS } from './backup.js';

let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('daily-log', 1);
    // Runs on first launch (and if the version number goes up): create the tables.
    request.onupgradeneeded = () => {
      for (const [store, keyPath] of Object.entries(STORE_KEYS)) request.result.createObjectStore(store, { keyPath });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

// A transaction is all-or-nothing: if any write fails, none of them happen.
async function run(stores, mode, work) {
  const database = await open();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    const request = work(transaction);
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const getAll = store => run([store], 'readonly', t => t.objectStore(store).getAll());
export const get = (store, key) => run([store], 'readonly', t => t.objectStore(store).get(key));
export const put = (store, record) => run([store], 'readwrite', t => { t.objectStore(store).put(record); });
export const remove = (store, key) => run([store], 'readwrite', t => { t.objectStore(store).delete(key); });

export const writeMany = (changes, { wipeFirst = false } = {}) =>
  run(Object.keys(STORE_KEYS), 'readwrite', t => {
    for (const store of Object.keys(STORE_KEYS)) {
      if (wipeFirst) t.objectStore(store).clear();
      for (const record of changes[store] ?? []) t.objectStore(store).put(record);
    }
  });
