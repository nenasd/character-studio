import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelLoadState } from '../src/core/model-load-state.js';

test('model preparation retains ownership until the caller finishes cleanup', () => {
  const loads = new ModelLoadState(), states = [];
  loads.subscribe(state => states.push(state));
  const first = loads.begin();
  loads.advance(first, 'decoding');loads.advance(first, 'preparing');
  assert.equal(loads.busy, true);
  assert.throws(() => loads.begin('motion'), { code: 'MODEL_LOAD_BUSY' });
  loads.finish(first, { completed: true });
  assert.equal(loads.busy, false);
  assert.deepEqual(states.map(s => s.phase), ['idle', 'reading', 'decoding', 'preparing', 'ready']);
});
test('failed loading releases ownership and a later load can succeed', () => {
  const loads = new ModelLoadState();
  const failed = loads.begin();loads.finish(failed, { completed: false });
  assert.equal(loads.state.phase, 'failed');
  const next = loads.begin();loads.advance(next, 'preparing');loads.finish(next, { completed: true });
  assert.equal(loads.state.phase, 'ready');
});
test('late completion of an old load cannot unlock the current load', () => {
  const loads = new ModelLoadState(), old = loads.begin();
  loads.finish(old, { completed: true });const current = loads.begin('motion');
  assert.throws(() => loads.finish(old, { completed: true }), { code: 'MODEL_LOAD_STALE_OPERATION' });
  assert.equal(loads.busy, true);assert.equal(loads.state.id, current.id);
  loads.advance(current, 'applying');loads.finish(current, { completed: true });
});
test('operation modes cannot borrow each other phases or move backwards', () => {
  const loads = new ModelLoadState(), motion = loads.begin('motion');
  assert.throws(() => loads.advance(motion, 'preparing'), /phase transition/);
  loads.advance(motion, 'decoding');
  assert.throws(() => loads.advance(motion, 'reading'), /phase transition/);
  loads.finish(motion, { completed: false });
});
test('observers receive snapshots and can unsubscribe without changing ownership', () => {
  const loads = new ModelLoadState();let events = 0;
  const unsubscribe = loads.subscribe(state => { events++;state.busy = true; });
  assert.equal(loads.state.busy, false);unsubscribe();
  const operation = loads.begin();loads.finish(operation, { completed: true });
  assert.equal(events, 1);assert.equal(loads.busy, false);
});
