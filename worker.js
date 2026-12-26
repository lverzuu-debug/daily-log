// worker.js: runs the slow jobs (statistics, reading Apple Health) on a second thread, so the screen never freezes.
import { analyse } from './analysis.js';
import { fakeData } from './fake.js';
import { readHealth } from './health.js';

// Made-up data with two planted links, so you can see what Insights will look like.
const example = () => fakeData({
  days: 84, seed: 22,
  effects: [{ tag: 'onion', outcome: 'discomfort', lag: 0, size: 1.5 }, { tag: 'bran', outcome: 'constipation', lag: 2, size: 1.5 }],
});

self.onmessage = async ({ data }) => {
  try {
    const result = data.health
      ? await readHealth(data.health, data.from)
      : analyse(data.demo ? example() : data.input, data.options);
    self.postMessage({ id: data.id, result });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) });
  }
};
