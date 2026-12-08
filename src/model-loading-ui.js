const messages = {
  reading: '모델 파일을 읽는 중…',
  decoding: '모델 데이터를 준비하는 중…',
  preparing: '화면을 준비하는 중…',
  applying: '모션을 연결하는 중…',
};

// Maps loading state to controls; it does not start loads, own model resources,
// or decide whether source assembly/appearance has been verified.
export function installModelLoadingUi(loads, document) {
  const overlay = document.getElementById('loading');
  const controls = ['open', 'add-motion', 'sample'].map(id => document.getElementById(id));
  let previous = null;
  return loads.subscribe(state => {
    if (state.busy && !previous) {
      previous = controls.map(control => control.disabled);
      for (const control of controls) control.disabled = true;
    } else if (!state.busy && previous) {
      controls.forEach((control, index) => { control.disabled = previous[index]; });
      previous = null;
    }
    overlay.classList.toggle('hidden', !state.busy);
    overlay.dataset.phase = state.phase;
    if (state.busy) overlay.textContent = messages[state.phase];
  });
}
