// insights.js: the Insights screen. The maths lives in analysis.js; this only draws it.
import { addDays, dayKey, experimentLabel } from './model.js';
import { buildDataset, DEFAULT_WINDOWS, evaluateExperiment, experimentDay, makeSchedule, OUTCOMES, RULES, weightAfterPoo, weightTrend } from './analysis.js';
import { newId, remove, save, saveSettings, state } from './store.js';
import { compute } from './compute.js';
import { button, card, h, niceDay, quiet, svg, toggle } from './ui.js';

let cache = {}, demo = false, allWeight = false;
const redraw = () => document.dispatchEvent(new Event('data-changed'));

// ---------- Findings ----------

function when(f) {
  const name = f.name[0].toLowerCase() + f.name.slice(1);
  const before = f.lag === 1 ? 'the day after' : `${f.lag} days after`;
  if (f.kind === 'food') return f.lag === 0 ? `on days you had ${name}` : `${before} you had ${name}`;
  if (f.kind === 'med') return f.lag === 0 ? `on days you took ${name}` : `${before} you took ${name}`;
  return f.lag === 0 ? `after ${name}` : `${before} ${name}`;
}

function bar(label, value, max, cls) {
  return h('div', { class: 'bar' },
    h('div', { class: 'row between' }, h('span', {}, label), h('strong', {}, value.toFixed(1))),
    svg('svg', { width: '100%', height: 10, 'aria-hidden': 'true' },
      svg('rect', { class: 'track', width: '100%', height: 10, rx: 4 }),
      svg('rect', { class: cls, width: `${(100 * value) / max}%`, height: 10, rx: 4 })));
}

function findingCard(f, tested) {
  const { label, max } = OUTCOMES[f.outcome];
  const names = [f.name, ...f.inseparable.map(o => o.name)].join(' or ');
  return card(
    h('span', { class: `badge ${f.level.toLowerCase()}` }, f.level === 'Tested' ? 'Tested' : `${f.level} confidence`),
    h('h3', {}, `Possible link: ${names} and ${label}`),
    h('p', {}, f.outcome === 'loose'
      ? `You had ${Math.abs(f.gap).toFixed(1)} ${f.gap > 0 ? 'more' : 'fewer'} loose poos a day (counted up to ${max}) ${when(f)}.`
      : `${label[0].toUpperCase() + label.slice(1)} was ${Math.abs(f.gap).toFixed(1)} points ${f.gap > 0 ? 'higher' : 'lower'} (out of ${max}) ${when(f)}.`),
    bar(`With (${f.n1} days)`, f.with, max, 'with'),
    bar(`Without (${f.n0} days)`, f.without, max, 'without'),
    f.level === 'Low' && h('p', { class: 'note' }, 'Treat this as a hunch: links at this level are often luck.'),
    f.inseparable.length > 0 && h('p', { class: 'note' }, 'These nearly always come together in your logs, so the app cannot tell which one it is. Try one without the other.'),
    f.explainedBy && h('p', { class: 'note' }, `Probably explained by ${f.explainedBy.name}: the gap mostly disappears when like days are compared.`),
    f.kind === 'med' && h('p', { class: 'note' }, 'You may take this because things are already bad, so this cannot show whether it helps or harms. Ask your GP or pharmacist about that.'),
    f.isGroup && h('p', { class: 'note' }, 'This is a whole food group. Tag the specific foods to narrow it down.'),
    h('details', {}, h('summary', {}, 'The numbers'),
      quiet(`p = ${f.p.toFixed(4)}, q = ${f.q.toFixed(3)} after correcting for ${tested} tests. p is how often shuffled days gave a gap this big.`)));
}

function results(result, isDemo) {
  const running = state.experiments.some(x => x.status === 'running');
  const s = result.suggestion;
  return [
    !result.findings.length && card(h('h3', {}, 'No links yet'),
      h('p', {}, 'Nothing stands out from chance so far. That is a real answer, and more days can change it.')),
    result.findings.map(f => findingCard(f, result.tested)),
    s && (isDemo || !running) && card(
      h('h3', {}, `Test next: ${s.name}`),
      h('p', {}, `Your strongest untested link (with ${OUTCOMES[s.outcome].label}). Six weeks: three with and three without, in random order. The first 3 days of each week don’t count.`),
      s.kind === 'food' && h('p', { class: 'note' }, 'Change only this. Check with your GP or a dietitian before cutting foods out.'),
      s.factorId === 'fibre' && h('p', { class: 'note' }, 'Raise it gently, using soluble fibre such as oats rather than bran.'),
      !isDemo && button('Start tomorrow', async () => {
        await save('experiments', {
          id: newId(), factorId: s.factorId, name: s.name, kind: s.kind, outcome: s.outcome,
          direction: Math.sign(s.gap), weeks: makeSchedule(addDays(dayKey(Date.now()), 1)), status: 'running',
        });
        redraw();
      }, 'primary wide')),
    result.notEnough.length > 0 && h('details', { class: 'card' }, h('summary', {}, 'Not enough days to test yet'),
      quiet(`Each needs ${RULES.minGroup} days with and ${RULES.minGroup} without. So far (days with): ${result.notEnough.map(x => `${x.name} ${x.with}`).join(', ')}.`)),
  ];
}

// ---------- Running and finished tests ----------

function experimentCards() {
  const today = dayKey(Date.now());
  return state.experiments.map(x => {
    const day = experimentDay(x, today);
    if (x.status === 'running' && day.phase === 'finished') {
      x.result = evaluateExperiment(x, state);
      x.status = 'done';
      save('experiments', x);
    }
    const stop = label => button(label, async () => {
      if (!confirm(`${label}? Your logs are kept.`)) return;
      await remove('experiments', x.id);
      redraw();
    }, 'link');
    const title = h('h3', {}, `Test: ${x.name} and ${OUTCOMES[x.outcome].label}`);
    if (x.status === 'running') {
      return card(title,
        h('p', {}, day.phase === 'before' ? `Starts ${niceDay(x.weeks[0].start)}.`
          : `Week ${day.week} of 6: ${experimentLabel(x, day.on)}.${day.ignored ? ' (Clearing-out day, not counted.)' : ''}`),
        h('ul', { class: 'weeks' }, x.weeks.map((w, i) => h('li', { class: day.week === i + 1 ? 'now' : '' },
          h('span', {}, `Week ${i + 1}, from ${niceDay(w.start, { day: 'numeric', month: 'short' })}`),
          h('span', {}, w.on ? 'with' : 'without')))),
        stop('Stop this test'));
    }
    const r = x.result;
    const verdict = {
      held: `The link showed again: ${r.on?.toFixed(1)} with, ${r.off?.toFixed(1)} without.`,
      'not held': `The link did not show again: ${r.on?.toFixed(1)} with, ${r.off?.toFixed(1)} without.`,
      short: 'Not enough check-ins to judge (needs 6 counted days with and 6 without).',
    }[r.verdict];
    return card(title, h('p', {}, verdict),
      r.followed !== null && quiet(`Your logs matched the plan on ${Math.round(100 * r.followed)}% of counted days.`),
      stop('Remove this result'));
  });
}

// ---------- Weight ----------

function weightCard() {
  if (!state.settings.weightOn) return null;
  const trend = weightTrend(state.days);
  const every = state.days.filter(d => Number.isFinite(d.weightKg)).sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  const recent = every.filter(d => d.dayKey >= addDays(dayKey(Date.now()), -90));
  const raw = allWeight || !recent.length ? every : recent;
  const footer = quiet('Losing a lot of weight for no reason needs an urgent GP appointment or a call to NHS 111.');
  if (!trend.length) return card(h('h3', {}, 'Weight'), quiet('Weigh in on at least 4 days in a week to see a 7-day average.'), footer);

  const first = raw[0].dayKey, span = Math.max(1, (Date.parse(raw.at(-1).dayKey) - Date.parse(first)) / 86400e3);
  const shown = trend.filter(p => p.dayKey >= first);
  const values = [...raw.map(d => d.weightKg), ...shown.map(p => p.average)];
  const low = Math.floor(Math.min(...values) - 0.5), high = Math.ceil(Math.max(...values) + 0.5);
  const x = key => 36 + (290 * (Date.parse(key) - Date.parse(first))) / 86400e3 / span;
  const y = kg => 10 + (120 * (high - kg)) / (high - low);
  // Break the line where days are missing instead of drawing across the gap.
  const path = shown.map((p, i) => `${i && addDays(shown[i - 1].dayKey, 1) === p.dayKey ? 'L' : 'M'}${x(p.dayKey)} ${y(p.average)}`).join(' ');
  const average = new Map(trend.map(p => [p.dayKey, p.average]));
  const readout = quiet('Touch the chart to read a day.');
  const marker = svg('line', { class: 'marker', y1: 10, y2: 130, x1: -9, x2: -9 });
  const point = event => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * 340;
    const d = raw.reduce((best, c) => (Math.abs(x(c.dayKey) - at) < Math.abs(x(best.dayKey) - at) ? c : best));
    marker.setAttribute('x1', x(d.dayKey));
    marker.setAttribute('x2', x(d.dayKey));
    readout.textContent = `${niceDay(d.dayKey)}: ${d.weightKg} kg${average.has(d.dayKey) ? `, 7-day average ${average.get(d.dayKey).toFixed(1)} kg` : ''}`;
  };
  const text = (xx, yy, anchor, content) => svg('text', { x: xx, y: yy, 'text-anchor': anchor }, content);
  const chart = svg('svg', { class: 'chart', viewBox: '0 0 340 150', width: '100%', role: 'img', 'aria-label': 'Weight: daily weigh-ins and 7-day average' },
    [low, (low + high) / 2, high].map(v => [svg('line', { class: 'gridline', x1: 36, x2: 326, y1: y(v), y2: y(v) }), text(30, y(v) + 4, 'end', String(v))]).flat(),
    raw.map(d => svg('circle', { class: 'dot', cx: x(d.dayKey), cy: y(d.weightKg), r: 2.5 })),
    svg('path', { class: 'trend', d: path }),
    marker,
    text(36, 146, 'start', niceDay(first, { day: 'numeric', month: 'short' })),
    text(326, 146, 'end', niceDay(raw.at(-1).dayKey, { day: 'numeric', month: 'short' })));
  chart.addEventListener('pointerdown', point);
  chart.addEventListener('pointermove', point);

  const poo = weightAfterPoo(state.days, state.events);
  const signed = v => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} kg`;
  return card(
    h('h3', {}, 'Weight'),
    h('p', {}, '7-day average: ', h('strong', {}, `${trend.at(-1).average.toFixed(1)} kg`), ` (${niceDay(trend.at(-1).dayKey)})`),
    every.length > recent.length && h('div', { class: 'chips' },
      toggle('Last 3 months', !allWeight, () => { allWeight = false; redraw(); }),
      toggle(`All since ${niceDay(every[0].dayKey, { day: 'numeric', month: 'short', year: 'numeric' })}`, allWeight, () => { allWeight = true; redraw(); })),
    chart,
    h('div', { class: 'legend' }, h('span', { class: 'key-line' }, '7-day average'), h('span', { class: 'key-dot' }, 'daily')),
    readout,
    poo && h('p', {}, `Morning weigh-ins compared with your average: ${signed(poo.after)} after a day with a poo (${poo.nAfter}), ${signed(poo.none)} after a day without (${poo.nNone}).`),
    h('details', {}, h('summary', {}, 'As a table'),
      h('table', {}, h('tr', {}, h('th', {}, 'Day'), h('th', {}, 'Daily'), h('th', {}, 'Average')),
        raw.slice(-14).reverse().map(d => h('tr', {}, h('td', {}, niceDay(d.dayKey)), h('td', {}, String(d.weightKg)),
          h('td', {}, average.has(d.dayKey) ? average.get(d.dayKey).toFixed(1) : '–'))))),
    footer);
}

// ---------- The screen ----------

function windowPicker(windows) {
  const row = (outcome, options) => h('div', { class: 'chips' }, h('span', {}, `${OUTCOMES[outcome].label}:`),
    options.map(([lag, label]) => toggle(label, windows[outcome].includes(lag), async on => {
      const next = windows[outcome].filter(l => l !== lag).concat(on ? [lag] : []).sort();
      if (next.length) await saveSettings({ windows: { ...windows, [outcome]: next } });
      redraw();
    })));
  return h('details', { class: 'card' }, h('summary', {}, 'How far back to look'),
    row('discomfort', [[0, 'Same day'], [1, 'Day before']]),
    row('constipation', [[1, '1 day'], [2, '2 days'], [3, '3 days']]),
    row('loose', [[0, 'Same day'], [1, '1 day'], [2, '2 days']]),
    quiet('Set this from what you know, not to make a link appear: trying settings until something shows invents links.'));
}

export function insightsScreen() {
  const area = h('div', {});
  const screen = h('div', {}, h('h1', {}, 'Insights'), area);
  const windows = { ...DEFAULT_WINDOWS, ...state.settings.windows };
  const complete = buildDataset(state).completeDays;

  // Shows "working" first, then fills in when the worker replies.
  const show = (key, message, isDemo) => {
    const slot = h('div', {}, quiet('Working it out on your phone…'));
    const fill = result => slot.replaceChildren(...results(result, isDemo).flat().filter(Boolean));
    if (cache.key === key) fill(cache.result);
    else compute(message).then(result => { cache = { key, result }; fill(result); })
      .catch(error => slot.replaceChildren(h('p', { class: 'warning' }, `The analysis failed: ${error.message}`)));
    return slot;
  };

  if (demo) {
    area.append(
      h('p', { class: 'banner' }, 'Made-up data, not yours. Two links were planted: onion with discomfort, bran with constipation two days later.'),
      button('Back to my data', () => { demo = false; redraw(); }, 'wide'),
      show('demo', { demo: true, options: { windows: DEFAULT_WINDOWS } }, true));
    return screen;
  }

  area.append(...experimentCards());
  if (complete < RULES.minDays) {
    area.append(card(
      h('h3', {}, `${complete} of ${RULES.minDays} complete days`),
      h('progress', { max: RULES.minDays, value: complete }),
      h('p', {}, 'A day is complete once you do its evening check-in. Before this, most “links” would be luck, so none are shown.'),
      button('See an example with made-up data', () => { demo = true; redraw(); }, 'wide')));
  } else {
    area.append(quiet(`${complete} complete days. A possible link is not proof of cause.`),
      show(`${state.version}|${JSON.stringify(windows)}`, {
        input: { events: state.events, days: state.days, tags: state.tags, lists: state.lists, experiments: state.experiments },
        options: { windows },
      }, false),
      windowPicker(windows));
  }
  area.append(...[weightCard()].filter(Boolean));
  return screen;
}
