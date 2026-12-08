# Character Studio 작업 안내

설치된 게임 자산의 캐릭터·재질·부품·선택 모션을 복원해 보는 독립 데스크톱 앱이다.
스택: JavaScript ESM, Electron 33, Vite 6, Three.js 0.180, Python·C#/.NET 판독 워커, node:test·Playwright.
소스 버전은 package.json 기준 0.1.77이다. 확인한 기존 0.1.77 배포본에는 AnimeStudio/입력별 판독 경로가 없다.
프로젝트 `Start Character Studio.cmd`는 현재 소스를 실행한다. 기존 배포본·포터블 검증은 별도이며 외부 워커 준비 상태는 확인 필요.

## 폴더
- `src/`: 뷰어·UI·리그·렌더링 및 공통 런타임 검사.
- `tools/`: 판독기 어댑터·추출/변환/패키징·자원 정책·빌드 도구.
- `tests/`: 단위·합성·계약 검사와 일부 네이티브 검사.
- `harness/`: 앱/뷰어/추출 연결 검증. 명령별 입력·비용·검증 범위가 다르다.
- `desktop/`: Electron main/preload, IPC, 게임 가져오기 조정·등록·기존 저장 라이브러리.
- `docs/`: 통합 설계·이행 계획·공통 개발/실행 규칙·조사 문서.

## 먼저 읽을 곳 — 필요한 문서·절만 직접 열기
- 작업 재개: `reports/unified-import/HANDOFF.md` — 현 상태·실패·우선순위와 다음 행동.
- 모든 실행 전: `docs/execution-protocol.md` — 비용·검색·재시도·기록 규칙.
- 통합 범위/진행 판단: `docs/unified-import-plan.md` — S0~S5와 종료 조건.
- 계약/구조를 다룰 때: `docs/unified-import-design.md` — 공통 계약·정체성·수명주기.
- 추출·조립·판정 변경 전: `ASSEMBLY_GUIDELINES.md` — 원본 근거와 성공/실패 기준.
- 엔진별 추출·재질·뷰어 사용법 필요 시: `AI_GUIDE.md`의 해당 절만 읽기.
- 검사 명령/입력/범위 필요 시: `HARNESS.md`의 해당 절만 읽기.
- 실행 이력/미완료 확인: `reports/unified-import/README.md` 최신 절.
- 검사 재사용/신선도 확인: `reports/unified-import/ledger.md`.
- 표본 보존 비교: `reports/unified-import/baselines/representatives-v1.json`.
대형 AI_GUIDE·HARNESS 전체를 복사하거나 자동 포함하지 않는다.

## 실행·빌드
- `Start Character Studio.cmd`: 현재 프로젝트 소스와 워크스페이스로 실행. 구 release EXE로 자동 대체하지 않는다.
- `npm run desktop`: 프런트엔드 빌드 후 Electron 소스 앱 실행.
- `npm start`: 기존 dist로 Electron 실행. UI 변경 후에는 빌드 여부 확인.
- `npm run dev`: Vite UI 개발 서버. Electron IPC의 폴더 스캔 검증 범위는 별도다.
- `npm run build`: 프런트엔드 컴파일 확인. 워커/포터블 갱신의 증거로 쓰지 않는다.

## 검증 명령과 실행 시점
- 변경마다: `node --test <관련 .test.mjs/.test.cjs 파일>`로 영향받는 빠른 검사만 실행.
- 조립 정책 변경 예: `npm run test:assembly-policy`.
- 리그 코어 변경: `npm test`. 이 명령은 전체 제품 검사가 아니다.
- 단계 구현 준비 종료: 관련 `npm run test:import-pipeline` 또는 `npm run test:import-contracts`.
- `test:import-contracts`의 known-gaps/종료 코드 2는 통과가 아니다.
- `npm run test:components`는 넓은 묶음이다. 변경마다 실행하지 말고 필요 근거를 기록.
- 중간 연결 확인: 관련 합성/기존 표본의 짧은 하네스만. 입력은 HARNESS 해당 절에서 확인.
- 마지막 한 번: 실제 게임 폴더 전체 E2E·포터블·장시간 실측.
- ZZZ 최종 E2E 예: `node harness/installed-folder-index.mjs <폴더> --model-id <ID> --motions`.
- 최종 배포: `npm run package`, `npm run test:packaged`. 버전·출력 경로·기존 배포본 보존부터 확인.

## 명령 묶기 (호출 수 절감)
- 도구 호출 1회 = 대화 전체 재전송이다. Bash를 한 줄씩 나눠 보내지 않는다.
- 결과를 보고 판단할 필요가 없는 연속 명령(파일 확인·검사 여러 개·로그 요약·지문 기록)은 한 번의 Bash에 `;`/`&&`로 묶는다.
- 3단계 이상 반복되는 확인·검사 절차는 scratchpad 스크립트(.mjs/.sh)로 만들어 한 번에 실행한다.
- 출력은 항목별 pass/fail·핵심 수치만 화면에, 상세 로그는 파일로 보낸다(`> log 2>&1; tail -n 20 log`처럼).
- 실패 시 같은 명령을 조금씩 바꿔 반복하지 말고, 가설을 세운 뒤 필요한 확인을 한 번에 묶어 실행한다.
- 독립적인 읽기·검사는 같은 응답에서 병렬 호출한다.
- 명령 묶기는 호출 수 절감용이며, 추론·검증·로그 확인을 줄이는 근거로 쓰지 않는다.
- 실패나 예상 밖 결과가 나오면 요약에 의존하지 말고 상세 로그를 직접 읽는다.

## 유지할 제약
- 부분 조립·SDK만 읽은 결과는 성공이 아니다. 불명·실패를 정상 면제로 바꾸지 않는다.
- 사용자 등록·키 설정·저장 라이브러리·기준선 백업과 6GiB 자원 정책을 보존한다.
- 기존 HIT2/ODIN/GF2/ZZZ 동작과 원본 구성·독립 인스턴스·재질·모션을 보존한다.
- 특정 게임/캐릭터 예외·이름만의 병합·임의 관절/위치 보정·부품 숨김으로 통과시키지 않는다.
- 범위 밖: L1 저장소 확장, 리패킹, 원본 게임 실행·주입, 전용 런타임/셰이더 완전 재현.
- 기존 설계를 유지한다. 원인 확인과 관련 모듈의 수정·검증부터 진행한다.

## 실행·기록
- 실행 시점 의존 파일 SHA256 지문을 기록한다. Git 초기화·커밋·푸시는 사용자가 요청할 때만 하고, 요청 없이 하지 않는다.
- pass·fail·미실행과 신선도(현재/오래됨/미확인)를 구별하고 `reports/unified-import/ledger.md`를 갱신한다.
- 미실행을 통과로 쓰지 않는다. 과거 지문 미기록 결과에 현재 지문을 소급하지 않는다.
- 관련 코드·입력·실행기가 같으면 통과 결과를 재사용한다. 변경되면 오래됨으로 표시한다.
- 실패 재실행 전 가설·반증·기대 결과·예산을 기록한다. 독립적인 빠른 검사는 병렬 실행한다.
- 장시간 작업은 핸들·결과 경로를 기록하고 완료 통지 후 한 번 확인한다. 반복 폴링/중복 실행 금지.
- 출력은 항목명과 pass/fail/미실행, 실패 요약만. 상세 로그는 파일에 저장한다.
- 종료 전 README 최신 절에 완료/미완료·실행/미실행·열린 문제/다음 작업을 구분한다.

## 보조 도구
- Impeccable 4.8.0 CLI는 프로젝트에 설치돼 있다. `npm run ui:check` / `npm run ui:check:json`으로 UI 검사.
- Claude용 디자인 스킬은 확인한 경로에 없다. `node_modules/impeccable/README.md`에서 Claude·프로젝트 범위 설치 방법을 확인한다.
- REA는 기존 로컬 설치를 재사용할 수 있다. 설치 위치·Claude MCP/스킬 상태는 HANDOFF의 보조 도구 절을 확인한다.
- 스킬 문서와 MCP 연결은 별개다. 설정 변경 전 대상·기존 설정·백업 계획을 확인하며 Codex 설정을 덮어쓰지 않는다.

## 읽기 범위와 도구별 설정
- `.cache`, `release`, `reports`, `local-assets`, `node_modules`, `.npm-cache`, `backups`는 통째로 탐색하지 않는다.
- 위 경로는 장부·소스 설정 등으로 경로를 아는 특정 파일만 직접 연다. 키 본문은 로그에 넣지 않는다.
- `.codex`·`.agents`는 Codex 관련 설정이다. Claude의 도구·권한·스킬에 자동 승계된다고 가정하지 않는다.
- 작업 범위에 `AGENTS.md`가 있으면 확인하고 함께 준수한다. 충돌은 숨기지 말고 사용자 지시를 우선한다.
- 인계 시 프로젝트 루트·상위 폴더의 AGENTS.md는 미발견이다. 다른 작업 범위는 확인 필요.
