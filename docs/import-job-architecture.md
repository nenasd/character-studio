# 가져오기 작업과 뷰어 로딩의 책임

구조화 1~4차와 최종 검증 완료 · 0.1.83

## 현재 경계

| 모듈 | 소유하는 책임 | 맡지 않는 책임 |
|---|---|---|
| `desktop/game-imports.cjs` | 등록 원본·선택 문맥·결과 수용·캐시와 자격 정보 정책 | 프로세스 이벤트 처리, 실행 종료 상태 결정, IPC 결과 필드 조립 |
| `desktop/import-job-runner.cjs` | 단일 실행 소유권, 자식 프로세스·로그, 실패 분류 연결, 취소·종료·후처리 정착 | 게임/엔진 해석, 원본 관계 검증, 키·저장 라이브러리·캐시 보존 정책 |
| `desktop/import-job-status.cjs` | IPC로 전달할 상태와 결과 요약 | 작업 실행, 상태 변경, 원본 수용 판정 |
| `src/core/model-load-state.js` | 뷰어 로딩 작업의 소유권, 단계 진행과 종료 | DOM, 파서, Three.js 객체, 원본 외형의 검증 |
| `src/model-loading-ui.js` | 로딩 상태를 오버레이·입력 잠금에 반영 | 작업 시작, 모델 교체, 자원 정리, 성공 판정 |
| `desktop/import-request-plan.cjs` | 원본·판독기·옵션/설정 검증과 요청 계획 | 워커 실행과 결과 수용 |
| `desktop/import-preparation.cjs` | Unreal 버전/매핑 준비와 저장 실패 롤백 | 모델 변환, 준비 성공을 원본 복원으로 판정 |
| `desktop/import-cache-identity.cjs` | 비공개 결과 캐시·대체 대상 지문 | 공개 상태, 키 본문 노출 |
| `src/model-assets.js` | 형식 파싱과 파서/URL/리소스 범위 회수 | 현재 모델 선택과 장면 커밋 |
| `src/model-candidate.js` | 기존 모델 해제 전 후보·평가·리그 준비 | 현재 장면 해제/설치 |
| `src/model-scene.js` | 설치된 모델·믹서·장면 소속과 자원 해제 순서 | 패널/선택 UI, 원본 파싱 |
| `src/model-motion-playback.js` | 지연 모션 직렬화·늦은 결과 거부·추가 검증 | DOM, 원본 전체 모션 탐색 |
| `tools/import-worker-runtime.mjs` | 자원 정책에 따른 워커 순차 재예약 | 원본/모델 수용 판정 |
| `tools/import-reader-execution.mjs` | 실행기 정체성·작업 라우팅·요청 파일 수명 | 변환/패키징/렌더링 |
| `tools/import-model-preparation.mjs` | 형식별 변환과 부품/재질/물리 근거 보존 | 작업 시작·공개 상태 |
| `tools/import-package.mjs` | 공통 감사·매니페스트·스트리밍 패키징 | 네이티브 원본 탐색 |
| `tools/import-pipeline.mjs` | 읽기/변환/감사/패키징 단계 조정 | CLI 종료·컨트롤러 수명 |
| Cue/Unity/Anime 작업 처리기 | 엔진별 판독 준비·작업 계산·원본 문맥 | 앱 UI·원본 완전 복원의 임의 성공 판정 |

`GameImports.jobs`와 `active`는 기존 호출자·하네스를 위한 위임 접근자다. 실제 보관 위치는 `ImportJobRunner` 하나다. 새 기능에서 별도 실행 목록이나 활성 작업 플래그를 만들지 않는다.

## 백엔드 실행 흐름

`GameImports`가 원본과 요청을 확정하고, `ImportJobRunner.start`에 아래 경계를 전달한다.

- `accept(result)`: 원본 문맥과 결과를 검증하고 해당 서비스의 색인/구성에 반영한다. 실행 상태는 바꾸지 않는다.
- `onAccepted(result, append)`: 수용한 결과의 재사용 캐시와 보존 정책을 적용한다. 캐시 쓰기 경고는 정상 결과를 추출 실패로 바꾸지 않는다.
- `onFailure({phase,error,job})`: 서비스가 원본과 자격 정보 보호 정책을 적용해 진단 묶음을 만든다.
- `cleanup()`: 서비스 소유의 요청·비공개 중간물과 실패 작업 보존 정책을 처리한다.
- `cancelAcceptance()`: 결과 수용 중 안전하게 취소할 수 있는 구간을 서비스가 선언한다. 커밋 중인 결과를 취소됐다고 보고하지 않는다.

실행 단계는 `worker → acceptance → finalizing → settled`다. 캐시 수용은 `queued → acceptance → settled`를 사용한다. 실패·취소에서도 정착을 마쳐 활성 작업을 해제한다.

`ready`는 결과를 사용할 수 있다는 뜻이고, `settled`는 로그·캐시·정리까지 끝났다는 뜻이다. 앱 종료나 캐시 정리는 `job.settled`를 기다린다. 단순히 `ready`를 본 것만으로 해당 폴더를 지우지 않는다.

캐시 결과도 같은 수용/실패 회수를 사용하지만 새 판독기를 실행한 것으로 기록하지 않는다. 프로세스 실패·종료 0/실패 이벤트 모순·수용 거절은 정상 캐시로 승격하지 않는다.

## 뷰어 로딩 흐름

`ModelLoadState.begin(mode)`이 작업 토큰을 발급한다. 동시에 두 로딩을 시작할 수 없다. 오래된 토큰은 새 작업을 진행하거나 해제할 수 없다.

- 모델: `reading → decoding → preparing → ready/failed`
- 모션: `reading → decoding → applying → ready/failed`

여기서 `ready`는 자원 정리와 첫 화면 준비가 끝난 뷰어 사용 가능 상태다. `loadFiles`가 모델/파서 자원을 관리하고, 그 처리가 끝난 뒤에만 `finish`를 호출한다. 화면 코드는 상태를 구독해서 기존 버튼 상태를 저장·복원한다.

설치된 모델의 `assetToken`은 모델 정체성/교체를 구분한다. 로딩 작업 토큰은 실행 중 작업의 소유권을 구분한다. 서로 다른 개념을 같은 번호나 불리언으로 합치지 않는다.

추출 `ready`, 뷰어 `ready`, 원본 조립 검증 성공은 각각 다르다. 이 분리만으로 `assemblyVerified`·`viewerVerified`·원본 셰이더/외관 검증을 true로 바꾸지 않는다.

## 검증

`npm run test:import-pipeline`에 작업 관리자·로딩 상태·취소·실패·캐시·공개 상태 계약 검사를 등록했다. 0.1.82에서 129개를 통과했다. C 드라이브 공간 부족으로 검증 실행 시 TEMP/TMP/npm 캐시를 F 작업 폴더로 지정했다.

실제 정확한 기존 페오니 색인 문맥을 재사용해 `GameImports → ImportJobRunner → 추출/재질/패키징 → 수용 → open`을 실행했다. 캐시 미사용, 활성 작업 해제와 `settled`를 확인했다. 설치 전체 재스캔은 수행하지 않았다.

빌드된 앱에서는 페오니·보존 HIT2 표시, 읽기/디코딩/화면 준비 중 입력 잠금, Rig 교체·샘플 모션 재생/추가, 손상 입력 실패 시 기존 모델 유지, 재시도를 확인했다. 원본 모션 재추출이나 완전 외형 복원 검증은 아니다.

세부 결과와 의존 파일 SHA-256은 `.cache/import-validation/structure-pass1-20261207/verification.json`에 기록한다.

## 이행 항목과 후속 검증

1. 요청 계획·설정/매핑/판독기 준비·캐시 지문과 pre-job 소유권: 구조화 2차에서 분리·계약 검증.
2. 뷰어 모델 설치/해제·파싱·모션 제어: 구조화 3차에서 분리, 소스 앱 검증.
3. extract-game와 네이티브 작업별 처리기: 구조화 4차에서 분리, 관련 계약과 Anime 실제 원본 디코딩 검증. 최종 Unity/Cue 고정 입력·새 배포본 검증까지 완료. 자세한 범위는 이 문서의 최종 완료 절을 따른다.
4. 원본 근거는 공통 sourceAssemblyContract→패키지/뷰어 평가 경로를 유지한다. 전체 조립 수용 게이트 완성은 기존 통합 계획의 별도 미완료 범위이며, 이번 구조화만으로 failed/unverified를 성공으로 바꾸지 않는다.

한 단계마다 같은 원본 정체성과 사용자 동작을 유지하는지 검증한다. 이 1차 분리를 전체 구조 개편 완료로 취급하지 않는다.

## 구조화 2차 — 요청·준비·캐시 경계 (2026-12-08)

- `desktop/import-request-plan.cjs`: 원본 변경 확인, 판독기/버전/동작 지원 검증, 설정 저장 경계, 선택·부품·모션 문맥과 요청 계획을 담당한다. 워커 실행과 결과 수용은 하지 않는다. 등록/목록 접근/설정 저장은 좁은 콜백으로 받는다.
- `desktop/import-preparation.cjs`: Unreal 버전 시험과 타입 매핑 준비를 담당한다. 수동 매핑 보존, 미확인 시 생성 금지, 저장 실패 시 자격 정보 롤백, provisional 버전 구분을 유지한다.
- `desktop/import-cache-identity.cjs`: 비공개 캐시와 대체 대상 지문을 계산한다. 기존 파일/바이트/프로퍼티 순서를 유지해 Unity·Unreal·혼합 판독 계획의 이전 지문과 일치한다. 키 본문/지문을 공개 상태에 넣지 않는다.
- `ImportJobRunner.prepare`: 원본 조사 이전부터 준비 정착까지 소유한다. 앱 종료는 `shutdown({permanent:true})`로 준비를 기다리고 늦은 새 실행을 거부한다. 기존 `shutdown()`은 정리 후 재사용 가능하다. 준비 오류 진단도 정착 안에서 끝낸다.

소스 계약 묶음 142개 통과. 실제 앱/새 배포본 검증은 남은 뷰어·작업 처리기 분리 뒤 수행한다. 1차 앱 검증을 이번 변경 이후의 앱 검증으로 재사용하지 않는다. 상세 결과: `.cache/import-validation/structure-pass2-20261208/verification.json`.

## 구조화 3차 — 뷰어 모델과 모션 수명

- `src/model-assets.js`: GLB/glTF/FBX 파싱, 부가 원본 메타데이터 적용, URL/파서/리소스 범위의 성공·실패 회수를 담당한다. DOM/현재 모델 선택/저장 라이브러리에 접근하지 않는다.
- `src/model-candidate.js`: 현재 모델을 해제하기 전에 후보의 형상·원본 평가·루트 정규화·컨트롤러·외형 설정을 준비한다. 원본 아래 변환/골격/재질은 유지하며 장면에 설치하지 않는다.
- `src/model-scene.js`: 설치된 컨트롤러와 장면 소속, 믹서→장면 제거→자원 해제 순서를 소유한다. 해제 오류에도 자원을 회수하고 중복 해제를 막는다. UI 선택/핸들/패널은 main이 먼저 해제한다. main의 controller는 UI가 참조하는 현재 컨트롤러이며 실제 수명은 ModelScene이 관리한다.
- `src/model-motion-playback.js`: 지연 디코딩 직렬화, 선택 세대와 모델 정체성, 동시 재생 병합, 추가 모션의 대상/출처 중복 검사를 담당한다. DOM 반영은 콜백이다.

main은 파일/라이브러리/상태/장면/패널 연결과 설치 커밋을 조정한다. 기존 후보 준비 후 모델 교체 순서, 파일 실패 시 기존 모델 보존과 첫 화면 준비 후 ready를 유지한다. 검증은 `npm run test:viewer-lifecycle` 36개와 현재 소스 앱의 보존 페오니/HIT2 표시·Rig 교체/모션·손상 입력 복구·닫기/재열기다. 새 원본 디코딩·새 포터블 검증은 아니다. 결과는 `.cache/import-validation/structure-viewer-20261208/verification.json`.

## 구조화 4차 — 추출 CLI·처리기·네이티브 작업

CLI는 인수/컨트롤러 수명/최종 오류 이벤트만 소유한다. `import-worker-runtime`은 메모리 여유에 따른 순차 재예약, `import-reader-execution`은 실제 실행기 정체성·작업 지원·원본 판독·개인 요청 파일 회수, `import-model-preparation`은 형식별 변환·부품/재질/물리 근거 보존, `import-package`는 공통 감사·매니페스트·스트리밍 패키징, `import-pipeline`은 단계 조정을 소유한다. 모두 tools 아래 .mjs다. 준비 사전 조사 실패도 worker-request 회수 범위 안에 있다. 새 모듈 바이트는 비공개 캐시 의존성이며 대체 대상 지문의 필드/순서는 유지한다.

Cue는 장착 provider/request 문맥을 CueOperations 인스턴스 하나가 유지한다. Index/Parts/Inspect/Motion/Model/Metadata 처리기를 분리했고 export와 Blender의 공통 원본 선택·변환 관계를 유지한다. Unity는 Host의 오류/정리, SourcePreparation의 판독 준비, Index/Metadata/Postprocessing/Model 처리기와 Common/Request로 나눴다. manager 참조를 준비/후처리에서 갱신해도 Host가 최종 정리한다. Anime은 Worker의 계약·보호/보고, OperationPlan의 순서, ScriptRunner의 프로세스/파이프/후손 회수를 분리했다. 세 워커는 -structure1 버전과 새로운 전용 출력 폴더를 사용한다.

증거: 파이프라인 152개·게시 네이티브 8개·Blender/런타임 5개 pass, Anime 같은 원본 재디코딩 캐시 미사용→ready/settled/open pass. 엄격 패키지 해시 차이는 유지했으며, glTF의 40개 차이는 같은 픽셀의 경로 기반 파생 이름/참조로 각각 입증했다. 56개 이미지 바이트와 형상/골격/애니메이션/버퍼 값이 같다. 원본 조립 failed/unverified는 그대로다. `.cache/import-validation/structure-extraction-20261208/verification.json` 참조.

## 최종 완료 — 합의한 구조화 범위 / 0.1.83

요청 계획·설정/판독 준비·캐시 지문, 작업 실행/공개 상태, 뷰어 파싱/후보/장면 수명/모션, 추출 CLI/판독/변환/공통 패키징과 세 엔진 작업 처리기의 분리를 완료했다. 전면적인 원본 복원이나 모든 기존 통합 계획의 완료를 뜻하지 않는다. 원본 identity/구성/품질 규칙, 자격 정보·저장 라이브러리, 캐시 정책과 최대 6GiB/대형 워커 1개 정책은 보존했다.

관련 검사는 import-pipeline 152개, 게시 native operations 8개, Blender/runtime 5개, viewer lifecycle 36개다. 서로 중복된 검사가 있어 단순 합산하지 않는다. 구현 지문은 그대로이고 package.json 버전/빌드 경로만 최종 배포로 갱신했다. 실제 앱에서 네 보존 표본·교체·실패 복구/재시도·닫기/재열기·모션·오프라인 저장 라이브러리를 검증했다. 실제 NSIS 포터블을 소스 폴더가 없는 형제 경로에서 실행해 내장 런타임 준비/정체성/모델 표시를 확인했다. ASAR의 현재 데스크톱 코드·빌드 화면 파일과 런타임 모듈·워커도 실제 바이트와 대조했다.

고정 원본: Anime의 같은 원본 새 디코딩과 캐시 재사용, Cue의 old/new 참조 파일 35개 동일, Unity의 원본 ID 일치·FBX 객체 1,443개/연결 1,800개/모든 비식별자 값 동등·동일 셰이더 보강 단계의 부가 자료/참조 파일 48개 동일을 확인했다. FBX 생성 ID/FileId/생성 시각과 파생 텍스처 이름으로 생긴 엄격 파일 해시 차이는 그대로 기록하고 별도 동등성 증거만 인정했다. 이전 원본 출력은 덮지 않았다.

한계: GF2 새 전체 색인은 4개 원본을 읽지 못해 indexComplete=false다. 페오니·새 Cue/Unity 패키지의 공통 원본 조립 평가도 failed/unverified를 유지한다. 원본 외형·셰이더·게임 제어/모션 완전 복원 및 통합 수용 게이트의 기존 미완료는 별도다. 구조화로 이 판정을 성공으로 승격하지 않는다.

전체 증거와 요구별 완료 감사: `.cache/import-validation/structure-final-20261208/verification.json`, `completion-audit.json`. 전달 파일: `release/0.1.83/Character Studio 0.1.83.exe`, SHA256 `061abf40c096af161e4225c0bafd4830dd2a0994deb110249fe78e6ae6f5cef3`. 패키지에 동봉된 문서는 빌드 시점이며 최종 실행 증거는 현재 프로젝트의 구조 문서와 진행 장부를 따른다.
