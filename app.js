// app.js: starts the app and switches between the four screens.
import { load } from './store.js';
import { historyScreen, todayScreen } from './screens.js';
import { insightsScreen } from './insights.js';
import { settingsScreen } from './settings.js';
import { button, h } from './ui.js';

const main = document.querySelector('main');
const nav = document.querySelector('nav');
let current = 'today';

const SCREENS = {
  today: ['Today', () => todayScreen(() => go('settings'))],
  history: ['History', historyScreen],
  insights: ['Insights', insightsScreen],
  settings: ['Settings', settingsScreen],
};

function render() {
  const y = window.scrollY;
  main.replaceChildren(SCREENS[current][1]());
  nav.replaceChildren(...Object.entries(SCREENS).map(([key, [label]]) => {
    const tab = button(label, () => go(key));
    if (key === current) tab.setAttribute('aria-current', 'page');
    return tab;
  }));
  window.scrollTo(0, y);
}
function go(screen) {
  current = screen;
  render();
  window.scrollTo(0, 0);
}

document.addEventListener('data-changed', render);
// Coming back to the app may be on a new day.
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

load().then(render).catch(error => {
  main.replaceChildren(h('p', { class: 'warning' }, `Could not open the database: ${error?.message ?? error}`));
});

// Offline support, and ask iPhone not to clear the data when space is low.
navigator.serviceWorker?.register('sw.js');
navigator.storage?.persist?.();
