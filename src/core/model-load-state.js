const phases = {
  character: ['reading', 'decoding', 'preparing'],
  motion: ['reading', 'decoding', 'applying'],
};

// Operation ownership is independent of the installed model's identity. A
// failed/new load must not release another operation's controls or workspace.
export class ModelLoadState {
  #active = null;
  #sequence = 0;
  #listeners = new Set();
  #state = { busy: false, id: null, mode: null, phase: 'idle' };

  get busy() { return this.#active !== null; }
  get state() { return { ...this.#state }; }

  subscribe(listener) {
    this.#listeners.add(listener);
    listener(this.state);
    return () => this.#listeners.delete(listener);
  }

  #publish(state) {
    this.#state = state;
    for (const listener of this.#listeners) listener(this.state);
  }

  begin(mode = 'character') {
    if (this.busy) throw Object.assign(new Error('이전 불러오기가 완료될 때까지 기다려 주세요.'), { code: 'MODEL_LOAD_BUSY' });
    if (!phases[mode]) throw new Error('Unsupported model load mode');
    const operation = Object.freeze({ id: ++this.#sequence, mode });
    this.#active = operation;
    this.#publish({ ...operation, busy: true, phase: 'reading' });
    return operation;
  }

  advance(operation, phase) {
    this.#assertOwner(operation);
    const order = phases[operation.mode];
    if (!order.includes(phase) || order.indexOf(phase) < order.indexOf(this.#state.phase)) {
      throw new Error('Invalid model load phase transition');
    }
    this.#publish({ ...operation, busy: true, phase });
  }

  finish(operation, { completed }) {
    this.#assertOwner(operation);
    this.#active = null;
    this.#publish({ ...operation, busy: false, phase: completed ? 'ready' : 'failed' });
  }

  #assertOwner(operation) {
    if (this.#active !== operation) throw Object.assign(new Error('다른 불러오기 작업의 상태를 변경할 수 없습니다.'), { code: 'MODEL_LOAD_STALE_OPERATION' });
  }
}
