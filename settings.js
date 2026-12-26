// settings.js: backup, restore and your own lists.
import { dayKey, dose } from './model.js';
import { planImport } from './health.js';
import { compute } from './compute.js';
import { daysCSV, eventsCSV, makeBackup } from './backup.js';
import { activeList, activeTags, addImported, allData, newId, restore, save, saveSettings, remove, state } from './store.js';
import { button, card, field, h, niceDay, openSheet, quiet, toast, toggle } from './ui.js';

export const VERSION = '1.2';
const redraw = () => document.dispatchEvent(new Event('data-changed'));

// iPhone: the share sheet ("Save to Files") works best from a Home Screen app.
async function saveFiles(files) {
  if (navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return true; }
    catch (error) { if (error.name === 'AbortError') return false; }
  }
  for (const file of files) { // fallback: ordinary download
    const url = URL.createObjectURL(file);
    const link = h('a', { href: url, download: file.name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  return true;
}

function backupCard() {
  // Build the files as soon as the screen opens: iPhone only allows sharing straight after a tap.
  let json, csv;
  const jsonButton = button('Back up everything (JSON)', async () => {
    if (await saveFiles([json])) { await saveSettings({ lastBackup: Date.now() }); redraw(); }
  }, 'primary wide');
  const csvButton = button('Export for Excel (CSV)', () => saveFiles(csv), 'wide');
  jsonButton.disabled = csvButton.disabled = true;
  allData().then(data => {
    const today = dayKey(Date.now());
    json = new File([JSON.stringify(makeBackup(data))], `daily-log-backup-${today}.json`, { type: 'application/json' });
    const file = (name, text) => new File(['﻿', text], `daily-log-${name}-${today}.csv`, { type: 'text/csv' });
    csv = [file('entries', eventsCSV(data.events, data.tags, data.lists)), file('days', daysCSV(data.days, data.lists))];
    jsonButton.disabled = csvButton.disabled = false;
  });

  const picker = h('input', { type: 'file', accept: '.json,application/json', onchange: async e => {
    const chosen = e.target.files[0];
    e.target.value = '';
    if (!chosen) return;
    let data;
    try { data = JSON.parse(await chosen.text()); } catch { return toast('That file is not a backup'); }
    restoreSheet(data);
  } });
  const last = state.settings.lastBackup;
  return card(h('h2', {}, 'Backup'), jsonButton, csvButton,
    h('label', { class: 'file' }, 'Restore from a backup', picker),
    quiet(last ? `Last backup: ${niceDay(dayKey(last))}` : 'Never backed up.'),
    quiet('Backups and CSV files hold your health logs and are not encrypted. Keep them somewhere private.'));
}

function restoreSheet(data) {
  const apply = async mode => {
    try { await restore(data, mode); }
    catch (error) { return toast(error.message); }
    sheet.close();
    redraw();
    toast('Backup restored');
  };
  const sheet = openSheet('Restore', [
    h('p', {}, `This file holds ${data?.events?.length ?? 0} entries and ${data?.days?.length ?? 0} days.`),
    button('Merge: add what’s missing, keep newer edits', () => apply('merge'), 'primary wide'),
    button('Replace everything on this phone', () => {
      if (confirm('Replace everything? What is on this phone now will be deleted and cannot be recovered.')) apply('replace');
    }, 'danger'),
  ]);
}

let healthMessage = '';
function healthCard() {
  const from = h('input', { type: 'date', value: state.settings.healthFrom ?? '2026-01-01', 'aria-label': 'Import from' });
  const status = h('p', { class: 'note', hidden: !healthMessage }, healthMessage);
  const say = text => { healthMessage = text; status.textContent = text; status.hidden = false; };
  const picker = h('input', { type: 'file', onchange: async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    say('Reading your Health export. A big one can take a minute; keep the app open.');
    try {
      const found = await compute({ health: file, from: from.value });
      const plan = planImport(found, state, { weightOn: state.settings.weightOn });
      await addImported(plan);
      await saveSettings({ healthFrom: from.value });
      const { weights, sleep, workouts } = plan.counts;
      healthMessage = `Added ${weights} weigh-ins, ${sleep} nights of sleep and ${workouts} workouts. Nothing you typed was changed.`;
      redraw();
    } catch (error) {
      say(error.message);
    }
  } });
  return card(h('h2', {}, 'Apple Health'),
    quiet('In the Health app, tap your picture, then “Export All Health Data”, and save it to Files. Choose that file here. It is read on your phone and not uploaded.'),
    field('Import from', from),
    h('label', { class: 'file' }, 'Choose Health export', picker),
    status,
    quiet('This is a one-way copy. Export again whenever you want newer data.'));
}

function tagSheet(tag) {
  const name = h('input', { type: 'text', value: tag?.name ?? '', autocapitalize: 'none' });
  const words = h('input', { type: 'text', value: (tag?.keywords ?? []).join(', '), autocapitalize: 'none' });
  let isGroup = Boolean(tag?.isGroup);
  const sheet = openSheet(tag ? 'Edit tag' : 'New tag', [
    field('Name', name),
    field('Also tag when I type (separate with commas)', words),
    toggle('This is a food group (never suggested for testing)', isGroup, v => { isGroup = v; }),
    tag && button('Remove tag', async () => {
      if (!confirm(`Remove “${tag.name}”? Old entries keep it.`)) return;
      await save('tags', { ...tag, archived: true });
      sheet.close();
      redraw();
    }, 'danger'),
  ], {
    async onSave() {
      if (!name.value.trim()) return false;
      const keywords = words.value.split(',').map(w => w.trim().toLowerCase()).filter(Boolean);
      await save('tags', { ...tag, id: tag?.id ?? newId(), name: name.value.trim().toLowerCase(), keywords, isGroup });
      redraw();
    },
  });
}

function listCard(title, type) {
  const input = h('input', { type: 'text', placeholder: 'Add another' });
  return card(h('h2', {}, title),
    h('ul', { class: 'rows' }, activeList(type).map(item => h('li', {}, h('span', {}, [item.name, dose(item)].filter(Boolean).join(', ')), button('Remove', async () => {
      if (!confirm(`Remove “${item.name}”? Old entries keep it.`)) return;
      await save('lists', { ...item, archived: true });
      redraw();
    }, 'link')))),
    h('div', { class: 'row' }, input, button('Add', async () => {
      if (!input.value.trim()) return;
      await save('lists', { id: newId(), type, name: input.value.trim() });
      redraw();
    }, 'small')));
}

export function settingsScreen() {
  const storage = quiet('Checking storage…');
  navigator.storage?.persisted?.().then(yes => {
    storage.textContent = yes ? 'Storage: protected from automatic clearing.' : 'Storage: not marked persistent by this browser. Keep backups.';
  });
  return h('div', {},
    h('h1', {}, 'Settings'),
    backupCard(),
    healthCard(),
    card(h('h2', {}, 'Tags'),
      h('div', { class: 'chips' }, activeTags().map(t => button(t.name, () => tagSheet(t), 'chip')), button('+ New tag', () => tagSheet(), 'chip soft'))),
    card(h('h2', {}, 'Favourites'), state.favourites.length
      ? h('ul', { class: 'rows' }, state.favourites.map(f => h('li', {}, h('span', {}, f.label), button('Remove', async () => {
        await remove('favourites', f.id);
        redraw();
      }, 'link'))))
      : quiet('Tick “Save as favourite” when logging food.')),
    listCard('Laxatives, medication and supplements', 'med'),
    listCard('Exercise types', 'exercise'),
    card(h('h2', {}, 'Weight'),
      toggle(state.settings.weightOn ? 'Weight tracking: on' : 'Weight tracking: off', state.settings.weightOn, async on => {
        await saveSettings({ weightOn: on });
        redraw();
      })),
    card(h('h2', {}, 'About'), storage,
      quiet('Everything stays on this phone. The app has no accounts and sends nothing anywhere.'),
      quiet(`Version ${VERSION}`)));
}
