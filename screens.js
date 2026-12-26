// screens.js: the Today and History screens.
import { BRISTOL, dayKey, dose, experimentLabel, ymd } from './model.js';
import { experimentDay } from './analysis.js';
import { dayRecord, eventsOn, saveDay, state } from './store.js';
import * as forms from './forms.js';
import { button, card, clock, h, niceDay, quiet } from './ui.js';

const nameOf = (list, id) => list.find(x => x.id === id)?.name ?? '?';

export function describe(e) {
  if (e.kind === 'food') {
    const tags = (e.tagIds ?? []).map(id => nameOf(state.tags, id));
    return e.text + (tags.length && tags.join(', ') !== e.text ? ` (${tags.join(', ')})` : '') + (e.photoId ? ' 📷' : '');
  }
  if (e.kind === 'bm') {
    const extra = [e.straining && 'straining', e.incomplete && 'incomplete', e.blood && 'blood'].filter(Boolean);
    return [`Poo: type ${e.bristol}, ${BRISTOL[e.bristol - 1].toLowerCase()}`, ...extra, e.note].filter(Boolean).join(', ');
  }
  if (e.kind === 'med') return [nameOf(state.lists, e.medId), dose(e)].filter(Boolean).join(', ');
  if (e.kind === 'exercise') {
    const parts = [nameOf(state.lists, e.exId), e.minutes && `${e.minutes} min`, e.effort].filter(Boolean).join(', ');
    return e.note ? `${parts}: ${e.note}` : parts;
  }
  const parts = ['bloating', 'gas', 'pain'].filter(k => Number.isFinite(e[k])).map(k => `${k} ${e[k]}`);
  return `${e.checkIn ? 'Check-in' : 'Symptoms'}: ${parts.join(', ')}`;
}

const entryList = events => (events.length
  ? h('ul', { class: 'entries' }, events.map(e => h('li', {}, button(
    [h('span', { class: 'time' }, clock(e.at)), h('span', {}, describe(e))],
    () => (e.checkIn ? forms.checkinForm(e.dayKey) : forms.editEvent(e))))))
  : quiet('Nothing logged yet.'));

function water(key) {
  const glasses = dayRecord(key).waterGlasses;
  const change = async by => {
    await saveDay(key, { waterGlasses: Math.max(0, (dayRecord(key).waterGlasses ?? 0) + by) });
    document.dispatchEvent(new Event('data-changed'));
  };
  return h('section', { class: 'card row between' },
    h('span', {}, glasses === undefined ? 'Water: not logged' : `Water: ${glasses} ${glasses === 1 ? 'glass' : 'glasses'}`),
    h('span', { class: 'row' }, button('−', () => change(-1), 'small'), button('+1', () => change(1), 'primary small')));
}

export function experimentBanner(today) {
  const experiment = state.experiments.find(x => x.status === 'running');
  if (!experiment) return null;
  const day = experimentDay(experiment, today);
  if (day.phase === 'finished') return h('p', { class: 'banner' }, 'Your 6-week test has finished. See Insights.');
  if (day.phase === 'before') return h('p', { class: 'banner' }, `Test starts ${niceDay(experiment.weeks[0].start)}: ${experiment.name}.`);
  return h('p', { class: 'banner' }, h('strong', {}, `Test week ${day.week} of 6: `), experimentLabel(experiment, day.on));
}

export function todayScreen(openSettings) {
  const today = dayKey(Date.now());
  const done = dayRecord(today).checkedInAt;
  const yesterdayKey = forms.yesterday();
  const missedYesterday = !dayRecord(yesterdayKey).checkedInAt && eventsOn(yesterdayKey).length > 0;
  const favourites = [...state.favourites].sort((a, b) => b.useCount - a.useCount).slice(0, 10);
  const backupDue = state.events.length > 20 && Date.now() - (state.settings.lastBackup ?? 0) > 7 * 86400e3;

  return h('div', {},
    h('h1', {}, niceDay(today, { weekday: 'long', day: 'numeric', month: 'long' })),
    experimentBanner(today),
    forms.morningCard(today),
    h('div', { class: 'grid' },
      button('Food', () => forms.foodForm(), 'big primary'),
      button('Poo', () => forms.pooForm(), 'big primary'),
      button('Symptoms', () => forms.symptomForm(), 'big'),
      button('Exercise', () => forms.exerciseForm(), 'big'),
      button('Laxatives and medication', () => forms.medForm(), 'big full'),
      button(done ? 'Evening check-in ✓' : 'Evening check-in', () => forms.checkinForm(today), `big full${done ? ' done' : ''}`)),
    missedYesterday && button('Finish yesterday’s check-in', () => forms.checkinForm(yesterdayKey), 'wide'),
    water(today),
    favourites.length > 0 && card(h('span', { class: 'label' }, 'Favourites: one tap saves'),
      h('div', { class: 'chips' }, favourites.map(f => button(f.label, () => forms.logFavourite(f), 'chip')))),
    card(entryList(eventsOn(today))),
    backupDue && button('Back up your data (over a week since the last one)', openSettings, 'wide warning'));
}

// ---------- History ----------

let month, selected;
export function historyScreen() {
  const today = dayKey(Date.now());
  selected ??= today;
  month ??= selected.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const redraw = () => document.dispatchEvent(new Event('data-changed'));
  const go = by => { month = ymd(new Date(y, m - 1 + by, 1)).slice(0, 7); redraw(); };

  const blanks = (new Date(y, m - 1, 1).getDay() + 6) % 7; // weeks start on Monday
  const days = new Date(y, m, 0).getDate();
  const withEntries = new Set(state.events.map(e => e.dayKey));
  const cells = [
    ...['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => h('span', { class: 'weekday' }, d)),
    ...Array.from({ length: blanks }, () => h('span', {})),
    ...Array.from({ length: days }, (_, i) => {
      const key = `${month}-${String(i + 1).padStart(2, '0')}`;
      const record = dayRecord(key);
      const cls = ['day', record.checkedInAt && 'done', withEntries.has(key) && 'has', key === today && 'today'].filter(Boolean).join(' ');
      const b = button(String(i + 1), () => { selected = key; redraw(); }, cls);
      b.disabled = key > today;
      b.setAttribute('aria-pressed', String(key === selected));
      b.setAttribute('aria-label', `${niceDay(key)}${record.checkedInAt ? ', check-in done' : ''}`);
      return b;
    }),
  ];
  const record = dayRecord(selected);
  const count = state.days.filter(d => d.checkedInAt && !d.unusual).length;

  return h('div', {},
    h('h1', {}, 'History'),
    card(
      h('div', { class: 'row between' }, button('‹', () => go(-1), 'small'),
        h('strong', {}, new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })),
        button('›', () => go(1), 'small')),
      h('div', { class: 'calendar' }, cells),
      quiet(`Filled: check-in done. Dot: something logged. ${count} complete ${count === 1 ? 'day' : 'days'} so far.`)),
    h('h2', {}, niceDay(selected, { weekday: 'long', day: 'numeric', month: 'long' })),
    forms.morningCard(selected),
    water(selected),
    card(entryList(eventsOn(selected)),
      record.unusual && quiet('Marked as ill or travelling: left out of the analysis.')),
    h('div', { class: 'grid' },
      button('+ Food', () => forms.foodForm({ day: selected })),
      button('+ Poo', () => forms.pooForm({ day: selected })),
      button('+ Symptoms', () => forms.symptomForm({ day: selected })),
      button('+ Exercise', () => forms.exerciseForm({ day: selected })),
      button('+ Laxatives and medication', () => forms.medForm({ day: selected }), 'full'),
      button(record.checkedInAt ? 'Edit check-in' : 'Add check-in', () => forms.checkinForm(selected), 'full')));
}
