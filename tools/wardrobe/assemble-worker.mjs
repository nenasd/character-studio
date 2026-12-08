// Runs the wardrobe assemble step (unzip parts, merge glTF, write the package) on a worker thread so the
// desktop main process stays responsive. Same function and arguments as the in-process call.
import { parentPort, workerData } from 'node:worker_threads';
import { assemble } from './assemble.mjs';

assemble(workerData).then(
  result => parentPort.postMessage({ ok: true, result }),
  error => parentPort.postMessage({ ok: false, message: error?.message ?? String(error), stack: error?.stack ?? null })
);
