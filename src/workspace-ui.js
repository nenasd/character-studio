const icons = {
  frame: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  panels: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  folder: '<path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11H3Z"/>',
};
const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;

// Presentation only: original elements, listeners and extraction contracts stay intact.
export function installWorkspaceUI({onLayoutChange = () => {}} = {}) {
  const $ = id => document.getElementById(id);
  const layout = document.querySelector('.layout');
  const inspector = layout.querySelector('aside:last-of-type');
  inspector.id = 'inspector';
  inspector.setAttribute('aria-label', '뷰어 설정');
  $('character-sidebar').setAttribute('aria-label', '캐릭터와 모션');
  $('status').after($('source-context-controls'));
  const controls = document.querySelector('header .row');
  controls.setAttribute('aria-label', '파일과 라이브러리');
  const importButton = $('game-import');
  importButton.classList.add('primary');
  importButton.innerHTML = svg('folder') + '<span>게임 폴더 가져오기</span>';
  $('open').classList.remove('primary');
  $('open').textContent = '모델 파일 열기';
  $('library').textContent = '저장 라이브러리';
  $('guide').textContent = '사용 가이드';
  $('guide').classList.add('quiet');
  $('sample').classList.add('quiet');
  // Keep every command in the main toolbar and in keyboard order.
  controls.replaceChildren($('guide'), $('sample'), $('library'), $('open'), importButton);
  const more = document.createElement('details');
  more.className = 'toolbar-more';
  const moreTitle = document.createElement('summary');moreTitle.textContent = '더 보기';more.append(moreTitle);
  const moreActions = document.createElement('div');moreActions.className = 'toolbar-more-actions';
  for (const [id, label] of [['guide','사용 가이드'],['sample','검증용 샘플'],['open','모델 파일 열기']]) {
    const action = document.createElement('button');action.textContent = label;
    action.onclick = () => { more.open = false;$(id).click(); };
    moreActions.append(action);
  }
  more.append(moreActions);controls.prepend(more);
  document.addEventListener('pointerdown', event => { if (!more.contains(event.target)) more.open = false; });
  more.addEventListener('keydown', event => { if (event.key === 'Escape') { more.open = false;moreTitle.focus();event.stopPropagation(); } });

  const tabs = document.createElement('div');
  tabs.className = 'inspector-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '뷰어 설정 분류');
  const groups = [ ['display', '화면·조명'], ['pose', '포즈'], ['motion', '모션'] ];
  const sections = [...inspector.children];
  const panels = new Map();
  for (const [key, label] of groups) {
    const button = document.createElement('button');
    button.id = 'inspector-tab-' + key;
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', 'inspector-panel-' + key);
    tabs.append(button);
    const panel = document.createElement('div');
    panel.id = 'inspector-panel-' + key;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    panels.set(key, panel);
  }
  for (const section of sections) {
    const key = section.querySelector('#bone-list, #aion2-body-enabled, #aion2-appearance-reset') ? 'pose'
      : section.querySelector('#speed, #physics') ? 'motion' : 'display';
    panels.get(key).append(section);
  }
  inspector.append(tabs, ...panels.values());
  function select(key, focus = false) {
    for (const [name, panel] of panels) {
      const button = $('inspector-tab-' + name), active = name === key;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
      if (active && focus) button.focus();
    }
  }
  tabs.addEventListener('click', event => {
    const button = event.target.closest('[role="tab"]');
    if (button) select(button.id.replace('inspector-tab-', ''));
  });
  tabs.addEventListener('keydown', event => {
    const index = groups.findIndex(([key]) => $('inspector-tab-' + key) === event.target);
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % groups.length;
    else if (event.key === 'ArrowLeft') next = (index + groups.length - 1) % groups.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = groups.length - 1;
    else return;
    event.preventDefault(); select(groups[next][0], true);
  });
  select('display');
  $('bone-list').addEventListener('change', () => select('pose'));

  const tools = document.createElement('div');
  tools.className = 'viewport-tools';
  tools.innerHTML = `<button id="toggle-inspector" aria-controls="inspector" aria-expanded="true" title="설정 패널 표시">${svg('panels')}<span>설정</span></button><button id="focus-view" aria-pressed="false" title="양쪽 패널 접기 / 펼치기">${svg('frame')}<span>집중 보기</span></button>`;
  $('viewport').append(tools);
  let focusMode = false;
  function inspectorState() {
    const narrow = matchMedia('(max-width: 1000px)').matches;
    const shown = !focusMode && (narrow ? layout.classList.contains('inspector-open') : !layout.classList.contains('inspector-closed'));
    inspector.inert = !shown;
    $('toggle-inspector').setAttribute('aria-expanded', String(shown));
  }
  $('focus-view').onclick = () => {
    focusMode = !focusMode;
    layout.classList.toggle('focus-view', focusMode);
    $('character-sidebar').inert = focusMode;
    $('sidebar-resize').inert = focusMode;
    $('focus-view').setAttribute('aria-pressed', String(focusMode));
    $('focus-view').querySelector('span').textContent = focusMode ? '패널 복원' : '집중 보기';
    inspectorState();
    onLayoutChange();
  };
  $('toggle-inspector').onclick = () => {
    if (focusMode) $('focus-view').click();
    if (matchMedia('(max-width: 1000px)').matches) layout.classList.toggle('inspector-open');
    else layout.classList.toggle('inspector-closed');
    inspectorState();
    onLayoutChange();
  };
  window.addEventListener('resize', inspectorState);
  window.addEventListener('studio-bone-selected', () => {
    if (focusMode) $('focus-view').click();
    layout.classList.remove('inspector-closed');layout.classList.add('inspector-open');
    select('pose');inspectorState();onLayoutChange();
  });
  inspectorState();

  const welcome = document.createElement('div');welcome.className = 'workspace-welcome';
  welcome.innerHTML = '<h2>캐릭터를 살펴보는 공간</h2><p>게임 속 외형을 찾아 불러오고,<br>포즈와 모션을 자유롭게 확인하세요.</p><div class="buttons"><button id="welcome-import" class="primary">게임 폴더 가져오기</button><button id="welcome-open">모델 파일 열기</button></div><p class="welcome-formats">.charpack · .glb · .gltf · .fbx</p>';
  $('viewport').append(welcome);
  $('welcome-import').onclick = () => $('game-import').click();
  $('welcome-open').onclick = () => $('open').click();
  const welcomeState = () => { welcome.hidden = $('drop-note').classList.contains('hidden'); };
  new MutationObserver(welcomeState).observe($('drop-note'), {attributes:true,attributeFilter:['class']});
  welcomeState();

  // A summary can stay closed without hiding failure reasons elsewhere in the UI.
  for (const panel of panels.values()) for (const section of panel.children) {
    const heading = section.querySelector('h2');
    if (!heading) continue;
    const names = {'PLAYBACK':'재생 설정','POSE / 관절 조작':'관절 조작','SECONDARY MOTION':'보조 흔들림','LIGHT / 추가 조명':'추가 조명','MATERIAL / 원본 입력 근사':'원본 재질 입력'};
    heading.textContent = names[heading.textContent] ?? heading.textContent;
    const notes = [...section.children].filter(node => node.matches('p.muted:not([id])'));
    if (notes.length) {
      const help = document.createElement('details');help.className = 'control-help';
      const summary = document.createElement('summary');summary.textContent = '설정 안내';
      help.append(summary, ...notes);section.append(help);
    }
  }
}
