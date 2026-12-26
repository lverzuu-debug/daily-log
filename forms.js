// forms.js: every way of logging something. Each one is a small full-screen card.
import { addDays, atHour, BRISTOL, dayKey, dose, DOSE_UNITS, suggestTags } from './model.js';
import * as db from './db.js';
import { activeList, activeTags, dayRecord, eventsOn, newId, remove, save, saveDay, state } from './store.js';
import { button, choices, field, h, niceDay, openSheet, quiet, toast, toggle } from './ui.js';

// Tells whichever screen is showing to redraw itself.
const refresh = () => document.dispatchEvent(new Event('data-changed'));

const toInput = time => new Date(time - new Date(time).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
// A new entry is "now" for today, or midday if you are filling in an earlier day.
const defaultTime = key => (!key || key === dayKey(Date.now()) ? Date.now() : atHour(key, 12));

function whenField(time) {
  const input = h('input', { type: 'datetime-local', value: toInput(time) });
  return { el: field('When', input), get: () => (input.value ? new Date(input.value).getTime() : Date.now()) };
}

async function saveEvent(old, kind, at, fields) {
  const event = { id: newId(), createdAt: Date.now(), ...old, kind, at, dayKey: dayKey(at), ...fields };
  await save('events', event);
  refresh();
  return event;
}
const logged = (message, event) => toast(message, async () => {
  await remove('events', event.id);
  if (event.photoId) await remove('photos', event.photoId);
  refresh();
});

function deleteButton(event, sheet) {
  return button('Delete entry', async () => {
    if (!confirm('Delete this entry? This cannot be undone.')) return;
    await remove('events', event.id);
    if (event.photoId) await remove('photos', event.photoId);
    sheet().close();
    refresh();
  }, 'danger');
}

// ---------- Food ----------

// Shrink photos to 1024px before saving. Redrawing also strips hidden data such as GPS location.
function shrink(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
      const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.7));
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not an image')); };
    image.src = url;
  });
}

export function foodForm({ event, day } = {}) {
  const manual = new Map((event?.tagIds ?? []).map(id => [id, true])); // your taps beat the suggestions
  for (const id of suggestTags(event?.text ?? '', activeTags())) if (event && !manual.has(id)) manual.set(id, false);
  const archived = (event?.tagIds ?? []).filter(id => state.tags.find(t => t.id === id)?.archived);
  let photoData = null, photoRemoved = false, asFavourite = false, sheet;

  const selected = () => activeTags()
    .filter(t => manual.get(t.id) ?? suggestTags(text.value, [t]).length > 0)
    .map(t => t.id);
  const chips = h('div', { class: 'chips' });
  const drawChips = () => {
    const on = new Set(selected());
    chips.replaceChildren(...activeTags().map(t => toggle(t.name, on.has(t.id), value => manual.set(t.id, value))));
  };
  const text = h('input', { type: 'text', value: event?.text ?? '', placeholder: 'e.g. porridge with milk', autocapitalize: 'sentences', oninput: drawChips });

  const newTag = h('input', { type: 'text', placeholder: 'New tag', autocapitalize: 'none' });
  const addTag = async () => {
    const name = newTag.value.trim().toLowerCase();
    if (!name) return;
    const tag = activeTags().find(t => t.name.toLowerCase() === name) ?? await save('tags', { id: newId(), name, keywords: [] });
    manual.set(tag.id, true);
    newTag.value = '';
    drawChips();
  };

  const preview = h('div', {});
  const showPhoto = src => preview.replaceChildren(src
    ? h('div', { class: 'photo' }, h('img', { src, alt: 'Food photo' }), button('Remove photo', () => { photoData = null; photoRemoved = true; showPhoto(); }, 'link'))
    : h('label', { class: 'file' }, 'Add photo', h('input', { type: 'file', accept: 'image/*', onchange: async e => {
      try { photoData = await shrink(e.target.files[0]); showPhoto(photoData); }
      catch { toast('That photo could not be read'); }
    } })));
  showPhoto();
  if (event?.photoId) db.get('photos', event.photoId).then(p => p && !photoData && !photoRemoved && showPhoto(p.dataUrl));

  const when = whenField(event?.at ?? defaultTime(day));
  const favourites = [...state.favourites].sort((a, b) => b.useCount - a.useCount).slice(0, 8);

  sheet = openSheet(event ? 'Edit food' : 'Food and drink', [
    text,
    !event && favourites.length > 0 && h('div', { class: 'chips' }, favourites.map(f => button(f.label, () => {
      text.value = f.label;
      manual.clear();
      f.tagIds.forEach(id => manual.set(id, true));
      drawChips();
    }, 'chip soft'))),
    field('Tags', chips, h('div', { class: 'row' }, newTag, button('Add', addTag, 'small'))),
    preview,
    !event && toggle('Save as favourite', false, v => { asFavourite = v; }),
    when.el,
    event && deleteButton(event, () => sheet),
  ], {
    async onSave() {
      const tagIds = [...selected(), ...archived], label = text.value.trim();
      if (!label && !tagIds.length && !photoData) { toast('Type something or pick a tag'); return false; }
      let photoId = event?.photoId;
      if (photoRemoved && photoId) { await remove('photos', photoId); photoId = undefined; }
      if (photoData) {
        photoId ??= newId();
        await save('photos', { id: photoId, dataUrl: photoData });
      }
      const name = label || activeTags().filter(t => tagIds.includes(t.id)).map(t => t.name).join(', ') || 'Photo';
      const saved = await saveEvent(event, 'food', when.get(), { text: name, tagIds, photoId });
      if (asFavourite) {
        const same = state.favourites.find(f => f.label.toLowerCase() === name.toLowerCase());
        await save('favourites', { id: newId(), useCount: 1, ...same, label: name, tagIds });
        refresh();
      }
      if (!event) logged(`Logged ${name}`, saved);
    },
  });
  drawChips();
  text.focus();
}

export async function logFavourite(favourite) {
  const event = await saveEvent(null, 'food', Date.now(), { text: favourite.label, tagIds: [...favourite.tagIds] });
  await save('favourites', { ...favourite, useCount: favourite.useCount + 1 });
  logged(`Logged ${favourite.label}`, event);
}

// ---------- Poo ----------

export function pooForm({ event, day } = {}) {
  let { straining = false, incomplete = false, blood = false, bristol } = event ?? {};
  let sheet;
  const when = whenField(event?.at ?? defaultTime(day));
  const warning = h('p', { class: 'warning', hidden: !blood },
    'Bleeding from your bottom needs an urgent GP appointment or a call to NHS 111.');
  const finish = async () => {
    const saved = await saveEvent(event, 'bm', when.get(), { bristol, straining, incomplete, blood });
    if (!event) logged(`Logged poo, type ${bristol}`, saved);
  };
  const types = h('div', { class: 'stack' }, BRISTOL.map((label, i) => {
    const b = button(`${i + 1}  ${label}`, async () => {
      bristol = i + 1;
      if (event) [...types.children].forEach(c => c.setAttribute('aria-pressed', String(c === b)));
      else { sheet.close(); await finish(); } // two taps: open, then pick the type
    }, 'wide');
    b.setAttribute('aria-pressed', String(bristol === i + 1));
    return b;
  }));
  sheet = openSheet(event ? 'Edit poo' : 'Log a poo', [
    when.el,
    h('div', { class: 'chips' },
      toggle('Straining', straining, v => { straining = v; }),
      toggle('Incomplete', incomplete, v => { incomplete = v; }),
      toggle('Blood', blood, v => { blood = v; warning.hidden = !v; })),
    warning,
    !event && quiet('Set any of the above first, then tap a type to save.'),
    types,
    event && deleteButton(event, () => sheet),
  ], { onSave: event && finish });
}

// ---------- Symptoms ----------

const LEVELS = [0, 1, 2, 3, 4, 5].map(n => [n, String(n)]);
const SYMPTOMS = [['bloating', 'Bloating'], ['gas', 'Gas'], ['pain', 'Pain']];
const symptomRows = values => SYMPTOMS.map(([key, label]) => {
  const row = choices(LEVELS, values[key], v => { values[key] = v; values.changed?.(); }, label);
  return { key, row, el: field(label, row) };
});

export function symptomForm({ event, day } = {}) {
  const values = { bloating: event?.bloating, gas: event?.gas, pain: event?.pain };
  const when = whenField(event?.at ?? defaultTime(day));
  let sheet;
  sheet = openSheet(event ? 'Edit symptoms' : 'Symptoms', [
    quiet('0 is none, 5 is the worst. Fill in only what you have.'),
    symptomRows(values).map(r => r.el),
    when.el,
    event && deleteButton(event, () => sheet),
  ], {
    async onSave() {
      const fields = Object.fromEntries(SYMPTOMS.map(([k]) => [k, values[k]]));
      if (Object.values(fields).every(v => v === undefined)) { toast('Pick at least one number'); return false; }
      const saved = await saveEvent(event, 'symptom', when.get(), fields);
      if (!event) logged('Logged symptoms', saved);
    },
  });
}

// ---------- Laxatives, medication and supplements ----------

const LAXATIVE_ADVICE = 'Under 18, take stimulant laxatives such as senna or bisacodyl only if a GP or pharmacist says it’s OK. ' +
  'Check with them too if you need any laxative for more than a week.';

export function medForm({ event, day } = {}) {
  let medId = event?.medId, sheet;
  const when = whenField(event?.at ?? defaultTime(day));
  const amount = h('input', { type: 'number', inputMode: 'decimal', step: 'any', min: '0', value: event?.amount ?? '', placeholder: 'Amount', 'aria-label': 'Amount' });
  const unit = h('select', { 'aria-label': 'Unit' }, DOSE_UNITS.map(u => h('option', { value: u }, u)));
  unit.value = event?.unit ?? 'sachet';
  const name = h('input', { type: 'text', placeholder: 'Or type a new one', autocapitalize: 'sentences' });
  const list = h('div', { class: 'chips' });
  const pick = med => {
    medId = med.id;
    name.value = '';
    amount.value = med.amount ?? '';
    if (med.unit) unit.value = med.unit;
    draw();
  };
  const draw = () => list.replaceChildren(...activeList('med').map(med => {
    const b = button(med.amount ? `${med.name} · ${dose(med)}` : med.name, () => pick(med), 'chip');
    b.setAttribute('aria-pressed', String(med.id === medId));
    return b;
  }));
  draw();
  name.addEventListener('input', () => { if (name.value.trim()) { medId = undefined; draw(); } });

  sheet = openSheet(event ? 'Edit dose' : 'Laxatives and medication', [
    field('What did you take?', list, name),
    field('How much?', h('div', { class: 'row' }, amount, unit)),
    when.el,
    quiet(LAXATIVE_ADVICE),
    event && deleteButton(event, () => sheet),
  ], {
    async onSave() {
      const typed = name.value.trim();
      const med = typed
        ? activeList('med').find(m => m.name.toLowerCase() === typed.toLowerCase()) ?? { id: newId(), type: 'med', name: typed }
        : state.lists.find(l => l.id === medId);
      const value = Number(amount.value);
      if (!med) { toast('Pick or type what you took'); return false; }
      if (!(value > 0)) { toast('Enter how much you took'); return false; }
      // A new entry also becomes the usual dose, so next time it is filled in for you.
      if (!event || typed) await save('lists', { ...med, amount: value, unit: unit.value });
      const saved = await saveEvent(event, 'med', when.get(), { medId: med.id, amount: value, unit: unit.value });
      if (!event) logged(`Logged ${med.name}, ${dose(saved)}`, saved);
    },
  });
}

// ---------- Exercise ----------

export function exerciseForm({ event, day } = {}) {
  let exId = event?.exId, effort = event?.effort, sheet;
  const when = whenField(event?.at ?? defaultTime(day));
  const name = h('input', { type: 'text', placeholder: 'Or type something else', autocapitalize: 'sentences' });
  const list = h('div', { class: 'chips' });
  const draw = () => list.replaceChildren(...activeList('exercise').map(x => {
    const b = button(x.name, () => { exId = x.id; name.value = ''; draw(); }, 'chip');
    b.setAttribute('aria-pressed', String(x.id === exId));
    return b;
  }));
  draw();
  name.addEventListener('input', () => { if (name.value.trim()) { exId = undefined; draw(); } });
  const minutes = h('input', { type: 'number', inputMode: 'numeric', min: '1', max: '1440', value: event?.minutes ?? '', placeholder: 'Minutes', 'aria-label': 'Minutes' });
  const quick = h('div', { class: 'chips' }, [30, 45, 60, 90].map(n => button(`${n} min`, () => { minutes.value = n; }, 'chip')));
  const note = h('input', { type: 'text', value: event?.note ?? '', placeholder: 'e.g. match, legs day, long walk', 'aria-label': 'Note' });

  sheet = openSheet(event ? 'Edit exercise' : 'Exercise', [
    field('What did you do?', list, name),
    field('How long?', quick, minutes),
    field('Effort', choices([['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']], effort, v => { effort = v; }, 'Effort')),
    field('Note', note),
    when.el,
    event && deleteButton(event, () => sheet),
  ], {
    async onSave() {
      const typed = name.value.trim();
      let type = typed ? activeList('exercise').find(x => x.name.toLowerCase() === typed.toLowerCase()) : state.lists.find(l => l.id === exId);
      if (!type && typed) type = await save('lists', { id: newId(), type: 'exercise', name: typed });
      if (!type) { toast('Pick or type what you did'); return false; }
      const saved = await saveEvent(event, 'exercise', when.get(), {
        exId: type.id, minutes: Number(minutes.value) || undefined, effort, note: note.value.trim() || undefined,
      });
      if (!event) logged(`Logged ${type.name}`, saved);
    },
  });
}

export const editEvent = event => ({ food: foodForm, bm: pooForm, symptom: symptomForm, med: medForm, exercise: exerciseForm })[event.kind]({ event });

// ---------- Evening check-in ----------

export function checkinForm(key = dayKey(Date.now())) {
  const record = dayRecord(key);
  const symptoms = () => eventsOn(key).filter(e => e.kind === 'symptom');
  const checkIn = symptoms().find(e => e.checkIn);
  // Start from the worst you already logged today, so you only confirm it.
  const worst = name => {
    const values = symptoms().map(e => e[name]).filter(Number.isFinite);
    return values.length ? Math.max(...values) : undefined;
  };
  const values = { bloating: worst('bloating'), gas: worst('gas'), pain: worst('pain') };
  if (checkIn) Object.assign(values, { bloating: checkIn.bloating, gas: checkIn.gas, pain: checkIn.pain });
  const draft = { fibre: record.fibre, stress: record.stress, exercise: record.exercise && [...record.exercise], unusual: Boolean(record.unusual) };
  // Exercise you already logged today is ticked for you.
  const done = eventsOn(key).filter(e => e.kind === 'exercise').map(e => e.exId);
  if (done.length) draft.exercise = [...new Set([...(draft.exercise ?? []), ...done])];

  let sheet;
  const ready = () => { if (sheet) sheet.saveButton.disabled = bottom.disabled = SYMPTOMS.some(([k]) => values[k] === undefined); };
  values.changed = ready;
  const rows = symptomRows(values);

  const poos = h('div', { class: 'row between' });
  const drawPoos = () => {
    const n = eventsOn(key).filter(e => e.kind === 'bm').length;
    poos.replaceChildren(
      h('span', {}, n ? `Poos logged: ${n}. That's all?` : 'No poo logged. Saving records “no poo this day”.'),
      button('Add one', () => pooForm({ day: key }), 'small'));
  };
  drawPoos();
  const watch = () => { drawPoos(); };
  document.addEventListener('data-changed', watch);

  const exercise = h('div', { class: 'chips' });
  const drawExercise = () => exercise.replaceChildren(
    ...activeList('exercise').map(x => toggle(x.name, draft.exercise?.includes(x.id) ?? false, on => {
      draft.exercise = (draft.exercise ?? []).filter(id => id !== x.id).concat(on ? [x.id] : []);
      drawExercise();
    })),
    toggle('None', draft.exercise?.length === 0, on => { draft.exercise = on ? [] : undefined; drawExercise(); }));
  drawExercise();

  const submit = async () => {
    const at = checkIn?.at ?? (key === dayKey(Date.now()) ? Date.now() : atHour(key, 21));
    await save('events', {
      id: newId(), createdAt: Date.now(), ...checkIn, kind: 'symptom', checkIn: true, at, dayKey: key,
      bloating: values.bloating, gas: values.gas, pain: values.pain,
    });
    await saveDay(key, { ...draft, checkedInAt: record.checkedInAt ?? Date.now() });
    refresh();
    toast('Day saved');
  };
  const bottom = button('Save the day', async () => { await submit(); sheet.close(); }, 'primary wide');

  sheet = openSheet(`Check-in, ${niceDay(key)}`, [
    button('No symptoms (all zero)', () => {
      for (const r of rows) { values[r.key] = 0; r.row.set(0); }
      ready();
    }, 'wide'),
    quiet('Worst of the day, 0 to 5'),
    rows.map(r => r.el),
    poos,
    field('Fibre', choices([['low', 'Low'], ['med', 'Med'], ['high', 'High']], draft.fibre, v => { draft.fibre = v; }, 'Fibre')),
    field('Stress (1 calm, 5 very stressed)', choices([1, 2, 3, 4, 5].map(n => [n, String(n)]), draft.stress, v => { draft.stress = v; }, 'Stress')),
    field('Exercise', exercise),
    toggle('Ill or travelling: leave this day out', draft.unusual, v => { draft.unusual = v; }),
    bottom,
    checkIn && button('Remove this check-in', async () => {
      if (!confirm('Remove this check-in? The day stops counting until you check in again.')) return;
      await remove('events', checkIn.id);
      await saveDay(key, { checkedInAt: undefined });
      sheet.close();
      refresh();
    }, 'danger'),
  ], { onSave: submit, onClose: () => document.removeEventListener('data-changed', watch) });
  ready();
}

// ---------- Morning: weight and sleep ----------

// Used on Today and on past days in History. Saves as soon as a value changes.
export function morningCard(key) {
  const record = dayRecord(key);
  const weight = h('input', {
    type: 'number', inputMode: 'decimal', step: '0.1', min: '25', max: '250', placeholder: 'kg', 'aria-label': 'Weight in kg',
    value: record.weightKg ?? '',
    onchange: async e => {
      const kg = e.target.value === '' ? undefined : Number(e.target.value);
      if (kg !== undefined && !(kg >= 25 && kg <= 250)) return toast('Enter a weight between 25 and 250 kg');
      await saveDay(key, { weightKg: kg });
      toast('Weight saved');
    },
  });
  const hours = Array.from({ length: 19 }, (_, i) => 3 + i / 2);
  const sleep = h('select', { 'aria-label': 'Hours of sleep', onchange: async e => {
    await saveDay(key, { sleepHours: e.target.value === '' ? undefined : Number(e.target.value) });
    toast('Sleep saved');
  } }, h('option', { value: '' }, 'Sleep'), hours.map(n => h('option', { value: String(n) }, `${n} h`)));
  sleep.value = record.sleepHours === undefined ? '' : String(record.sleepHours);
  return h('section', { class: 'card morning' },
    h('span', { class: 'label' }, key === dayKey(Date.now()) ? 'This morning' : 'Morning'),
    state.settings.weightOn && weight, sleep);
}

export const yesterday = () => addDays(dayKey(Date.now()), -1);
