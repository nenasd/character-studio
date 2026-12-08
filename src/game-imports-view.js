// Layout: source bar → character/appearance browser → appearance checks → troubleshooting drawer → sticky load footer.
// Every control keeps its id; character/appearance lists are native <select size> (placeholder first, so no auto-select is relied on).
// #import-entry stays a dropdown: the flow fills it with one option and relies on the dropdown auto-selecting it.
export function createGameImportDialog() {
  const dialog=document.createElement('dialog');dialog.id='game-import-dialog';dialog.setAttribute('aria-labelledby','import-heading');
  dialog.innerHTML=`
    <div class="library-header"><div><h2 id="import-heading">게임 폴더 가져오기</h2><p class="muted">설치된 게임에서 캐릭터 외형을 찾아 불러옵니다.</p></div><button id="import-close">닫기</button></div>
    <div class="import-connection">
      <div class="import-source-bar">
        <div class="import-source-current"><span class="import-source-caption">게임</span><div class="import-source-text"><p id="import-current-game" class="source" hidden></p><p id="import-format-status" class="source"></p></div></div>
        <div class="buttons"><button id="import-folder">게임 폴더 선택</button><button id="import-cancel" hidden>작업 취소</button></div>
      </div>
      <details id="import-source-options"><summary>등록한 게임 · 경로 직접 입력</summary>
        <div class="registered-field"><span id="import-registered-caption">등록한 게임</span><select id="import-registered" hidden aria-hidden="true" tabindex="-1"><option value="">등록 경로 선택</option></select>
          <div class="registered-picker"><button type="button" id="import-registered-button" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="import-registered-caption import-registered-text"><span id="import-registered-text">등록 경로 선택</span></button>
          <ul id="import-registered-list" role="listbox" aria-labelledby="import-registered-caption" tabindex="-1" hidden></ul></div></div>
        <div class="import-path-row"><label>설치 폴더 경로<input id="import-path" placeholder="설치된 게임 폴더의 전체 경로" autocomplete="off" spellcheck="false"></label><button id="import-scan">이 경로 가져오기</button></div>
        <dialog id="import-forget-confirm" aria-labelledby="import-forget-confirm-text"><p id="import-forget-confirm-text"></p><p class="muted">게임 원본과 추출 파일은 유지되고 등록만 해제됩니다.</p><div class="buttons"><button type="button" id="import-forget-yes" class="primary">예</button><button type="button" id="import-forget-no">아니오</button></div></dialog>
      </details>
      <div id="import-alert" class="import-alert" hidden><span id="import-alert-text"></span><button type="button" id="import-alert-action"></button></div>
      <p id="import-state" role="status"></p>
    </div>

    <section class="import-picker" aria-labelledby="import-picker-heading"><h3 id="import-picker-heading" class="visually-hidden">캐릭터와 외형 선택</h3>
      <div class="import-filters">
        <label>목록 보기<select id="import-view"><option value="characters">캐릭터별 외형</option><option value="models">모델 검색 · 부품 포함</option><option value="raw">원본 전체 · 미분류 포함</option></select></label>
        <label>분류<select id="import-audience"><option value="all">전체 · 미분류 포함</option><option value="player">플레이어블 후보</option><option value="npc">NPC 후보</option><option value="creature">몬스터·적 후보</option><option value="mount">탈것 후보</option><option value="pet">펫·동료 후보</option><option value="unknown">미분류</option></select></label>
        <label id="import-character-search-label">검색<input id="import-character-search" type="text" placeholder="캐릭터·외형 이름 또는 코드"></label>
        <label id="import-search-label">검색<input id="import-search" placeholder="모델·패키지 내부 이름"></label>
      </div>
      <div id="import-curated">
        <label id="import-uncertain-label" class="appearance-toggle" hidden><input id="import-uncertain" type="checkbox">미확인 외형 후보도 보기</label>
        <div class="import-browser">
          <label class="import-pane">캐릭터 / 체형·직업<select id="import-character" size="12"></select></label>
          <div class="import-pane">
            <label id="import-configuration-group-label" hidden>외형 코드 묶음<select id="import-configuration-group"></select></label>
            <label class="import-pane-fill"><span id="import-variant-label">외형 / 구성</span><select id="import-variant" size="12"></select></label>
          </div>
        </div>
      </div>
      <p id="import-candidate-state" class="muted"></p>
      <div class="import-models">
        <label id="import-kind-label">모델 종류<select id="import-kind"><option value="animated">캐릭터 / Animator</option><option value="object">일반·구형 모델</option><option value="all" selected>전체 모델</option></select></label>
        <label>원본 후보<select id="import-entry"></select></label>
        <div class="buttons import-pager"><button id="import-prev">이전 목록</button><span id="import-page"></span><button id="import-next">다음 목록</button></div>
        <label id="import-object-label" hidden>패키지 안의 모델<select id="import-object"></select></label>
      </div>
      <section id="import-composition-status" hidden aria-live="polite"></section>
      <details id="import-parts-panel" hidden><summary>얼굴·머리·헤어 바꾸기 (선택)</summary>
        <p class="muted">바꿀 부품을 모두 고른 뒤 불러오기를 누르세요. 연결 확인과 조립은 한 번에 진행합니다.</p>
        <label>얼굴 프리셋 후보<select id="import-face-candidate"></select></label><label>머리·헬멧 슬롯 후보<select id="import-head-candidate"></select></label><label>공용 헤어 후보<select id="import-hair-candidate"></select></label>
        <div id="import-parts-list"></div>
      </details>
      <details id="import-appearance-check"><summary>얼굴·헤어 구성 확인</summary>
        <label id="import-hidden-label" class="appearance-toggle"><input type="checkbox" id="import-hidden"> 원본에서 숨긴 외형·장비도 표시</label>
        <div class="import-appearance-grid">${['face','hair'].map((kind)=>`<div><p id="import-${kind}-status" class="muted">모델을 선택하세요.</p><label>직접 확인한 ${kind==='face'?'얼굴':'헤어'} 구성<select id="import-${kind}-choice"><option value="unknown">미확인</option><option value="embedded">현재 메시 안에 포함됨을 확인함</option><option value="none">원래 없는 외형임을 확인함</option></select></label></div>`).join('')}</div>
      </details>
    </section>

    <details id="import-advanced"><summary>문제 해결 · 고급 설정</summary>
      <div class="adv-body">
        <section class="adv-group" aria-label="감지 결과와 작업">
          <div class="adv-facts"><p id="import-profile" class="source"></p><p id="import-evidence" class="muted"></p><p id="import-catalog-detail" class="muted"></p></div>
          <div class="adv-actions"><button id="import-index">목록 다시 조사</button><button id="import-find-keys">키 탐색 다시 시도</button><button id="import-known" hidden>저장한 모델 라이브러리</button><span class="adv-spacer"></span><button id="import-forget" class="danger-soft">등록 해제</button></div>
        </section>
        <section class="adv-group" aria-labelledby="import-adv-read"><h4 id="import-adv-read">원본 읽기</h4><div class="adv-list">
          <label id="import-auto-key-label" class="adv-toggle"><input type="checkbox" id="import-auto-key" checked><span><span class="adv-row-title">암호화 키 자동 탐색</span><span id="import-key-search-help" class="adv-row-help">키가 필요하면 설치 폴더의 EXE·DLL·설정 텍스트를 실행하지 않고 조사합니다. 실제로 열리는 키만 연결합니다.</span></span></label>
          <details id="import-settings" class="adv-row" hidden><summary><span class="adv-row-title">키 · 타입 매핑</span><span id="import-settings-summary" class="adv-row-status"></span></summary><div class="adv-row-body">
            <p class="muted">두 칸 어디에 넣어도 앱이 내용으로 키와 매핑을 구분해 알맞은 쪽에 연결합니다. 칸은 어느 쪽이 비었거나 맞지 않는지 보여 주기 위해 나눠 둡니다.</p>
            <section id="import-key-field"><strong>AES 키</strong><textarea id="import-key-text" rows="2" spellcheck="false" autocomplete="off" placeholder="0x로 시작하는 64자리 키. 여러 개는 줄바꿈으로 구분 (FModel 키 JSON도 가능)"></textarea><div class="buttons"><button id="import-key-paste">붙여넣은 키 확인 후 연결</button><button id="import-key">키 파일 선택</button></div><p id="import-key-status" class="muted" role="status"></p></section>
            <section id="import-mapping-field"><strong>타입 매핑</strong><div class="buttons"><button id="import-mapping">매핑 파일 선택</button><button id="import-mapping-generate">실행 파일에서 매핑 생성</button><button id="import-mapping-reveal" hidden>생성 파일 위치 열기</button></div><p id="import-mapping-status" class="muted" role="status"></p><p id="import-mapping-generate-state" class="muted">게임 실행 파일(.exe)을 실행하지 않고 읽어 타입 매핑(.usmap)을 만듭니다. 만든 파일은 자동으로 연결하지 않으니 "매핑 파일 선택"에서 직접 선택하세요.</p></section>
            <p id="import-credentials" class="muted"></p><p class="muted">키는 암호화 디렉터리가 실제로 열리는지 확인한 뒤 연결합니다. 네트워크를 쓰지 않습니다.</p>
          </div></details>
          <details id="import-format-settings" class="adv-row" hidden><summary><span class="adv-row-title">엔진 형식</span><span id="import-format-summary" class="adv-row-status"></span></summary><div class="adv-row-body"><label>형식 설정<select id="import-engine"><option value="">자동 감지 (기본)</option><option value="unreal">언리얼 직접 지정</option><option value="unity">유니티 직접 지정</option></select></label></div></details>
          <details id="import-version-settings" class="adv-row" hidden><summary><span class="adv-row-title">해석 버전 · 게임 프로필</span><span id="import-version-summary" class="adv-row-status"></span></summary><div class="adv-row-body"><label>게임 이름으로 프로필 찾기<input id="import-version-search" type="search" autocomplete="off" spellcheck="false" placeholder="예: aion, mongil, valorant"></label><p id="import-version-search-state" class="muted" role="status"></p><label>언리얼 버전 / 게임 형식 프로필<select id="import-version"><option value="">자동 / 버전 미확인 시 패키지 목록만 조사</option></select></label><p id="import-version-help" class="muted"></p><p class="muted">게임별 항목은 파서의 파일 형식 예외 설정이며 앱 지원 검증 목록이 아닙니다.</p></div></details>
        </div>
        </section>
        <section class="adv-group" aria-labelledby="import-adv-diag"><h4 id="import-adv-diag">진단 · 기록</h4><div class="adv-list">
          <details id="import-archive-diagnostics" class="adv-row" hidden><summary><span class="adv-row-title">컨테이너 상태</span><span id="import-archive-status" class="adv-row-status"></span></summary><div class="adv-row-body"><p id="import-archive-summary" class="muted"></p><div id="import-archive-list"></div></div></details>
          <details id="import-key-evidence" class="adv-row" hidden><summary><span class="adv-row-title">자동 키 탐색 근거</span></summary><div class="adv-row-body"><pre id="import-key-evidence-text"></pre></div></details>
          <details id="import-log-panel" class="adv-row"><summary><span class="adv-row-title">작업 로그</span></summary><div class="adv-row-body"><pre id="import-log"></pre></div></details>
        </div>
        </section>
        <section class="adv-group" aria-labelledby="import-adv-maint"><h4 id="import-adv-maint">유지 관리</h4><div class="adv-list">
          <details id="import-cache-panel" class="adv-row"><summary><span class="adv-row-title">작업 캐시</span><span id="import-cache-state" class="adv-row-status" role="status"></span></summary><div class="adv-row-body"><p class="muted">전체 게임의 스캔·추출·모션과 옷장 작업 캐시를 삭제합니다. 등록한 경로·키·매핑과 저장 라이브러리는 보존합니다. 다음 사용 시 원본 목록을 다시 조사하고 옷장 부품을 다시 추출합니다.</p><div class="buttons"><button id="import-cache-info">캐시 용량 확인</button><button id="import-cache-clear" class="danger-soft">전체 작업 캐시 삭제</button></div></div></details>
        </div>
        </section>
        <p class="adv-footnote">분류와 캐릭터 묶음은 후보 판단이며 모델을 제외하는 기준이 아닙니다. 얼굴·헤어·무기·일반 모델과 종류를 아직 모르는 패키지도 원본 전체 보기에 남아 있습니다. 공식 변신 목록과 모델 수는 다를 수 있습니다.</p>
      </div>
    </details>
    <footer class="import-footer"><div class="import-selection"><p id="import-tree-path" class="source" aria-live="polite"></p><p id="import-load-reason" class="muted"></p></div><button id="import-load" class="primary" disabled>선택한 외형 불러오기</button></footer>`;
  return dialog;
}
