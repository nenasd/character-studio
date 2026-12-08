import { AION2_FEMALE_BODY_RANGES, AION2_BODY_UNCOMPARED, AION2_BODY_NON_BONE } from './core/aion2-body-preview.js';

// Bone sliders, then body material sliders (GetBodyMaterialParamMap -> live parameters of the body's compiled normal program).
const GROUPS = [
  ['전체', [['Height', '키'], ['Thick_AllBody', '전체 두께'], ['BMI', '체지방(BMI)']]],
  ['머리·목', [['Size_Head', '머리 크기'], ['Length_Neck', '목 길이'], ['Thick_Neck', '목 두께']]],
  ['상체', [['Width_Shoulder', '어깨 너비'], ['Size_Trapezius', '승모근'], ['Size_Deltoid', '삼각근'], ['Size_Lat', '광배근'],
    ['Size_Spine', '상체 두께'], ['Length_Spine', '상체 길이'], ['Length_Waist', '허리 위치'], ['Width_Waist', '허리 너비'], ['Size_Abdominal', '배']]],
  ['가슴', [['Size_Breast', '가슴 크기'], ['Pos_LR_Breast', '가슴 좌우'], ['Pos_UpDown_Breast', '가슴 위아래'], ['UpVolume_Breast', '가슴 윗볼륨']]],
  ['골반·엉덩이', [['Width_Pelvis', '골반 너비'], ['Size_Butt', '엉덩이 크기'], ['UpDown_Butt', '엉덩이 위아래']]],
  ['다리', [['Length_Thigh', '허벅지 길이'], ['Length_Calf', '종아리 길이'], ['Thick_Leg', '다리 두께'],
    ['Thick_Quadriceps', '허벅지 근육'], ['Thick_CalfMuscle', '종아리 근육'], ['Width_Foot', '발 너비']]],
  ['팔·손', [['Length_UpperArm', '위팔 길이'], ['Length_LowerArm', '아래팔 길이'], ['Thick_Arm', '팔 두께'], ['Thick_Upperarm', '위팔 두께'],
    ['Size_Biceps', '이두'], ['Size_Triceps', '삼두'], ['Thick_Forearm', '아래팔 두께'], ['Size_Hand', '손 크기'],
    ['Length_Finger', '손가락 길이'], ['Thick_Finger', '손가락 두께']]],
  ['피부 재질', [['Vein', '핏줄'], ['Arm_Intensity', '팔 근육 결'], ['Leg_Intensity', '다리 근육 결'], ['Velly_Intensity', '복부 결']]]
];

export function installAion2BodyPreview() {
  const section = document.createElement('section');
  section.className = 'block';
  section.hidden = true;
  const rows = GROUPS.map(([title, items], index) => `
    <details${index === 0 ? ' open' : ''}><summary>${title}</summary>${items.map(([key, label]) => {
      const [a, mid, b] = AION2_FEMALE_BODY_RANGES[key];
      const note = AION2_BODY_UNCOMPARED.includes(key) ? ' <small title="저장된 게임 캡처에서 이 입력의 값이 고정돼 입력 변화에 따른 결과는 대조하지 못했습니다.">실측 미대조</small>' : '';
      return `<label for="aion2-body-${key}">${label}${note}</label>
      <div class="range-pair">
        <input id="aion2-body-${key}" data-key="${key}" type="range" min="${Math.min(a, b)}" max="${Math.max(a, b)}" step="0.001" value="${mid}">
        <output for="aion2-body-${key}">${mid.toFixed(3)}</output>
      </div>`;
    }).join('')}</details>`).join('');
  section.innerHTML = `
    <h2>AION2 체형</h2>
    <p id="aion2-body-status" class="muted"></p>
    <label><input type="checkbox" id="aion2-body-enabled"> 게임 체형 계산 적용</label>
    <div id="aion2-body-sliders">${rows}</div>
    <p class="muted">복원 버튼은 불러온 체형의 초기값으로 돌아갑니다. BMI의 배 흔들림(스프링)은 정지 상태만 반영합니다. 피부 재질은 원본 몸 셰이더의 노멀 출력을 화면에서 계산하며, 조명은 뷰어 조명입니다.</p>
    <button type="button" id="aion2-body-reset">기본 체형으로 복원</button>`;
  document.querySelector('#bone-list').closest('section').after(section);
  const status = section.querySelector('#aion2-body-status');
  const toggle = section.querySelector('#aion2-body-enabled');
  const sliders = [...section.querySelectorAll('input[type=range]')];
  let preview;
  function refresh() {
    section.hidden = !preview;
    if (!preview) return;
    const verified = preview.guard.status === 'verified';
    status.textContent = verified
      ? `검증한 패치(런처 인덱스 ${preview.guard.launcherIndex})의 체형 계산입니다.`
      : `이 패치는 미검증이라 체형 슬라이더를 끕니다. ${preview.guard.reason ?? ''}`;
    if (preview.preset) status.textContent += ` · 체형 프리셋 ${preview.preset}`;
    toggle.disabled = !verified;
    toggle.checked = preview.enabled;
    const values = preview.values;
    for (const input of sliders) {
      input.disabled = !preview.enabled;
      input.value = values[input.dataset.key];
      input.nextElementSibling.value = Number(values[input.dataset.key]).toFixed(3);
    }
    const materials = preview.materialCount ?? 0;
    for (const input of sliders) if (AION2_BODY_NON_BONE.includes(input.dataset.key)) input.disabled = !preview.enabled || materials === 0;
    if (verified && materials === 0) status.textContent += ' 이 패키지의 몸 재질에는 원본 노멀 프로그램이 없어 피부 재질 슬라이더를 끕니다.';
    const missing = preview.missingBones;
    if (verified && missing.length) status.textContent += ` 이 모델에 없는 관절 ${missing.length}개는 건너뜁니다.`;
  }
  for (const input of sliders) input.oninput = () => { preview?.set(input.dataset.key, input.valueAsNumber); refresh(); };
  toggle.onchange = () => { preview?.setEnabled(toggle.checked); refresh(); };
  section.querySelector('#aion2-body-reset').onclick = () => { preview?.reset(); refresh(); };
  return { bind(next) { preview = next; refresh(); } };
}
