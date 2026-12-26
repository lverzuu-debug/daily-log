// model.js: shared definitions. No screen or database code in here.

// A "day" runs from 04:00 to 04:00, so a midnight snack counts as the night before.
const DAY_STARTS_AT = 4;

export function ymd(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
export const dayKey = time => ymd(new Date(time - DAY_STARTS_AT * 3600e3));

// Date maths on 'YYYY-MM-DD' strings. new Date(y, m, d) copes with month ends and clock changes.
export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
}
export function atHour(key, hour) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, hour).getTime();
}
export const daysBetween = (from, to) => Math.round((atHour(to, 12) - atHour(from, 12)) / 86400e3);
export const isWeekend = key => [0, 6].includes(new Date(atHour(key, 12)).getDay());

export const BRISTOL = [
  'Hard separate lumps', 'Lumpy sausage', 'Cracked sausage', 'Smooth and soft',
  'Soft blobs', 'Mushy', 'Watery',
];

// Stable ids mean a backup restored on a new phone merges cleanly with these.
const tag = (id, name, keywords, isGroup = false) => ({ id: `tag-${id}`, name, keywords, isGroup, updatedAt: 0 });
export const DEFAULT_TAGS = [
  tag('dairy', 'dairy', ['milk', 'cheese', 'yoghurt', 'yogurt', 'skyr', 'ice cream', 'butter', 'latte'], true),
  tag('wheat', 'wheat', ['bread', 'toast', 'pasta', 'pizza', 'wrap', 'wraps', 'bagel', 'sandwich', 'sourdough', 'pitta', 'spaghetti', 'macaroni', 'pan au raisin'], true),
  tag('oats', 'oats', ['porridge', 'granola', 'flapjack', 'oatmeal', 'oat']),
  tag('onion', 'onion', ['onions']),
  tag('garlic', 'garlic', []),
  tag('beans', 'beans and lentils', ['beans', 'lentils', 'chickpeas', 'hummus'], true),
  tag('eggs', 'eggs', ['egg', 'omelette', 'shakshuka']),
  tag('bran', 'bran', ['bran flakes']),
  tag('kiwi', 'kiwi', ['kiwis']),
  tag('apple', 'apple', ['apples']),
  tag('coffee', 'coffee', ['latte', 'espresso', 'cappuccino']),
  tag('fizzy', 'fizzy drink', ['cola', 'coke', 'lemonade']),
  tag('spicy', 'spicy food', ['curry', 'chilli', 'chili', 'chile', 'spicy']),
];

const item = (type, id, name) => ({ id: `${type}-${id}`, type, name, updatedAt: 0 });
export const DEFAULT_LISTS = [
  item('med', 'psyllium', 'Psyllium husk'),
  item('med', 'painkiller', 'Painkiller'),
  item('med', 'peppermint', 'Peppermint oil'),
  item('med', 'probiotic', 'Probiotic'),
  item('exercise', 'hockey', 'Hockey'),
  item('exercise', 'gym', 'Gym'),
];

// Which tags does this text mention? Whole words only, so "pineapple" is not "apple".
export function suggestTags(text, tags) {
  const lower = text.toLowerCase();
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return tags.filter(t => !t.archived && [t.name, ...(t.keywords ?? [])].some(word =>
    word && new RegExp(`(^|[^a-z])${escape(word.toLowerCase())}($|[^a-z])`).test(lower))).map(t => t.id);
}

// The daily instruction for a one-thing-at-a-time test.
export function experimentLabel(experiment, on) {
  if (experiment.kind === 'food') return on ? `have ${experiment.name} today` : `skip ${experiment.name} today`;
  return on ? `aim for ${experiment.name}` : 'stick to your normal routine';
}

export const DOSE_UNITS = ['sachet', 'tablet', 'capsule', 'drop', 'ml', 'mg', 'g', 'tsp', 'tbsp'];
export function dose({ amount, unit }) {
  if (!amount) return '';
  const plural = amount !== 1 && ['sachet', 'tablet', 'capsule', 'drop'].includes(unit) ? 's' : '';
  return `${amount} ${unit}${plural}`;
}
