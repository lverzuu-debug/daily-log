// compute.js: sends a job to the background thread and waits for the answer.
let worker, counter = 0;

export function compute(message) {
  worker ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const id = ++counter;
  return new Promise((resolve, reject) => {
    const listen = ({ data }) => {
      if (data.id !== id) return;
      worker.removeEventListener('message', listen);
      if (data.error) reject(new Error(data.error.replace(/^Error: /, '')));
      else resolve(data.result);
    };
    worker.addEventListener('message', listen);
    worker.postMessage({ id, ...message });
  });
}
