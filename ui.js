// ui.js: small helpers for building screens. No framework: h() creates real elements,
// and text is always added as text, so nothing you type can turn into code.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  return el;
}
export function svg(tag, attributes = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  el.append(...children.flat().filter(Boolean));
  return el;
}

export const button = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, label);
export const card = (...children) => h('section', { class: 'card' }, ...children);
export const quiet = text => h('p', { class: 'quiet' }, text);

// A row of buttons where one can be picked (0-5, Low/Med/High ...).
export function choices(options, value, onPick, label = '') {
  const row = h('div', { class: 'choices', role: 'group', 'aria-label': label });
  const set = next => {
    value = next;
    [...row.children].forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === value)));
  };
  row.append(...options.map(([key, text]) => button(text, () => { set(key); onPick(key); })));
  set(value);
  row.set = set;
  return row;
}
export function toggle(label, on, onChange) {
  const el = button(label, () => {
    on = !on;
    el.setAttribute('aria-pressed', String(on));
    onChange(on);
  }, 'chip');
  el.setAttribute('aria-pressed', String(on));
  return el;
}
export const field = (label, ...control) => h('div', { class: 'field' }, h('span', { class: 'label' }, label), ...control);

// Full-screen form. Save sits at the top so the keyboard never covers it.
export function openSheet(title, content, { onSave, saveLabel = 'Save', onClose } = {}) {
  const save = onSave && button(saveLabel, async () => {
    save.disabled = true; // stops a double tap saving twice
    if ((await onSave()) === false) save.disabled = false;
    else dialog.close();
  }, 'primary small');
  const dialog = h('dialog', { class: 'sheet' },
    h('header', {}, button('Cancel', () => dialog.close(), 'small'), h('h2', {}, title), save || h('span', { class: 'spacer' })),
    h('div', { class: 'sheet-body' }, content));
  dialog.addEventListener('close', () => {
    const message = dialog.querySelector('.toast'); // keep its Undo button after the form closes
    if (message) document.body.append(message);
    dialog.remove();
    onClose?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  return { close: () => dialog.close(), saveButton: save };
}

let toastTimer;
export function toast(message, undo) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: 'toast', role: 'status' }, h('span', {}, message),
    undo && button('Undo', async () => { el.remove(); await undo(); }, 'link'));
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(el);
  toastTimer = setTimeout(() => el.remove(), 5000);
}

export const clock = time => new Date(time).toTimeString().slice(0, 5);
export const niceDay = (key, options = { weekday: 'short', day: 'numeric', month: 'short' }) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', options);
};
