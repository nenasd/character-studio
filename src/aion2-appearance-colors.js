const fields = { hairRoot: '헤어 뿌리색', hairTip: '헤어 끝색', iris: '홍채색', pupil: '동공색' };

export function installAion2AppearanceColors() {
  const section = document.createElement('section');
  section.className = 'block';
  section.hidden = true;
  section.innerHTML = `
    <h2>AION2 헤어·눈 색상</h2>
    ${Object.entries(fields).map(([key, label]) => `
      <label class="range-pair"><span>${label}</span><input type="color" data-key="${key}"></label>
    `).join('')}
    <button id="aion2-appearance-reset" type="button" class="full">원본 색상으로 복원</button>
    <p class="status" role="status" hidden></p>`;
  document.querySelector('#aion2-body-status').closest('section').before(section);
  const inputs = [...section.querySelectorAll('input')], reset = section.querySelector('button'), status = section.querySelector('p');
  let colors;

  function refresh() {
    section.hidden = !colors;
    if (!colors) return;
    const values = colors.values;
    for (const input of inputs) {
      const key = input.dataset.key;
      input.parentElement.hidden = !Object.hasOwn(colors.defaults, key);
      input.value = values[key] ?? colors.defaults[key] ?? '#000000';
    }
    reset.disabled = !Object.keys(values).length;
  }

  for (const input of inputs) input.oninput = () => {
    try {
      colors?.set(input.dataset.key, input.value);
      status.hidden = true;
      reset.disabled = !Object.keys(colors?.values ?? {}).length;
    } catch (error) {
      status.textContent = `색상을 적용하지 못했습니다. ${error.message}`;
      status.hidden = false;
      refresh();
    }
  };
  reset.onclick = () => { colors?.restore(); status.hidden = true; refresh(); };
  return { bind(next) { colors = next; status.hidden = true; refresh(); } };
}
