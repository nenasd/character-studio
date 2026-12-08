# 가져오기 실패 진단 묶음 — 현황과 격차

작성: 2026-11-16 (Claude Code). 상태: **1~6단계 구현(단위·일부 실폴더·패널 UI 검증) / 외부 분석은 OpenAI 호환 공급자만 · 실제 API 호출 미실행**. 구현 상세는 [진행 기록](../reports/unified-import/README.md)의 2026-11-16 절. 목적은 실패한 가져오기를 외부 LLM(API)이나 개발자가 분석할 수 있게 한 파일로 모으는 진단 묶음의 설계 근거다. LLM 연동 자체는 이 문서 범위 밖이며, 진단 묶음은 LLM 없이도 그 자체로 쓸 수 있어야 한다.

원칙: 진단 묶음은 조립·판정에 쓰지 않는다. 자산 본문·키 본문은 넣지 않는다. 보고서는 제안이며 자동 패치는 하지 않는다.

## 1. 현재 남는 정보 (코드 기준)

| 단계 | 위치 | 남는 것 | 보존 |
| --- | --- | --- | --- |
| 폴더 조사 | `desktop/game-probe.cjs` `probeGame` | 엔진 증거(시그니처 종류), 관례 확장자/인식 형식 파일의 크기·형식·헤더 8바이트, 실행 파일 버전, 읽기 오류, 지문 | 메모리(`root.probe`)만. `registered-games.json`에는 id·경로·엔진만 저장 |
| 입력별 판독 계획 | `desktop/input-reader-plan.cjs` | 입력별 후보 판독기, `unresolvedInputs`(`format-or-role-unresolved`) | 별도 형식 판독기가 선언된 경우에만 생성. 색인 결과에 포함 |
| 작업 시작 전 검사 | `desktop/game-imports.cjs` (`UNREAL_VERSION_REJECTED`, `READER_OPERATION_NOT_AVAILABLE`, `MOTION_SEARCH_MODE_NOT_SUPPORTED`, `APPEARANCE_ATTACHMENT_REQUIRED`, `SOURCE_CONTEXT_MISMATCH` 등) | 예외 code·message | IPC 응답으로만 전달. 작업 폴더·파일 없음 |
| 워커 실행 | `tools/extract-game.mjs`, 워커 stdout/stderr | 마지막 `status:'failed'`의 code·message, 진행 JSON 줄 | `jobs/<id>/extract.log` 전체, 메모리 로그는 끝 20,000자 |
| 아카이브 상태 | `tools/cue-worker/Program.cs` → `export/archive-diagnostics.json` | 아카이브별 key-required / key-not-accepted / header-failed / mount-failed / not-registered / no-directory-index | **Unreal만**. 실패 정리 후에도 유지 |
| 성공했지만 불완전 | 색인 결과 `unloadedArchives`, `indexComplete`, `unresolvedInputs`, `unclassifiedPackages`, `registryDiagnostics`; 추출 `componentAudit.warnings`, `source-assembly-assessment.json`, `extraction-report.json`의 `failures` | 각각 별도 필드·파일 | 결과·캐시에 흩어져 있음 |
| 실패 작업 정리 | `import-cache.cjs` `pruneFailedJob` | 로그, `archive-diagnostics.json`, `pruned.json` | `request.json`은 `finally`에서 삭제됨 |
| 오류 문구 분류 | `tools/extraction-errors.mjs` | 정규식 6개 → code | `extract-zzz-entry.mjs`에서만 사용 |

## 2. 격차

1. **한 곳에 모이지 않는다.** 조사·계획·작업 전 예외·워커 로그·아카이브 진단·성공 결과의 불완전 표시가 메모리/IPC/여러 파일에 흩어져 있다.
2. **새 구조의 파일이 보이지 않는다.** `probeGame`은 관례 확장자이거나 시그니처를 인식한 파일만 `sources`에 넣는다. 처음 보는 확장자 + 처음 보는 헤더의 컨테이너는 파일 수에만 반영되고 경로·크기·헤더가 남지 않는다. 새 게임 실패 분석에서 가장 필요한 정보다.
3. **조사 결과가 디스크에 남지 않는다.** 앱을 다시 열면 실패 당시의 probe를 재현할 수 없다.
4. **작업 전 실패는 기록이 없다.** 판독기 미등록·버전 거부·지원하지 않는 동작은 작업 폴더가 생기기 전에 끝난다.
5. **요청이 남지 않는다.** `request.json`이 실패 후 삭제되어 어떤 선택·판독기·버전으로 실패했는지 로그에서 역추적해야 한다(키 후보 파일 삭제는 맞다).
6. **실패 단계가 거칠다.** `problem.stage`는 작업 종류(`index`/`export`…)이며 판독·디코딩·관계 해석·조립·재질·모션 중 어디인지 구분하지 않는다. 워커 예외는 대부분 `EXTRACTION_FAILED` + message이고 스택은 로그 텍스트에만 있다.
7. **Unity 쪽에 아카이브 진단이 없다.** Unreal의 `archive-diagnostics.json`에 해당하는 입력별 판독 상태가 Unity/AnimeStudio 경로에는 없다.
8. **"성공했지만 0개"를 실패로 보지 않는다.** 예: ZZZ 일반 스캔이 SDK 372개를 읽고 게임 Blocks 0개를 반환한 사례. 보호 컨테이너 시그니처가 확인된 입력 수와 그 입력에서 나온 항목 수를 대조하는 표시가 없다.

## 3. 진단 묶음 v1 제안

작업이 `failed`이거나 2.8의 이상이 있을 때 `jobs/<id>/diagnostic-bundle.json`(작업 전 실패는 `.cache/imports/diagnostics/<시각>.json`)을 남긴다.

```jsonc
{
  "schema": "import-diagnostic-bundle/v1",
  "app": { "version": "0.1.77", "readers": [{ "id": "...", "version": "..." }] },
  "source": {
    "fingerprint": "...", "engine": "unity|unreal|mixed|unknown", "files": 0,
    "evidence": [/* probe.evidence */],
    "extensionHistogram": { ".blk": 1200, ".xyz": 40 },        // 신규
    "unrecognizedSamples": [{ "path": "...", "size": 0, "headerHex": "64바이트" }], // 신규: 확장자별 상위 N개
    "versionInfo": {}
  },
  "plan": { "readerPlan": {}, "unresolvedInputs": [] },
  "request": { "operation": "...", "selectionId": "...", "version": "...", "credentials": { "keyFile": "present|absent", "mappingFile": "present|absent" } },
  "failure": { "phase": "pre-job|probe|read|decode|relation|assembly|material|motion|acceptance", "code": "...", "message": "...", "stackTail": "..." },
  "coverage": { "archiveDiagnostics": {}, "unloadedArchives": 0, "protectedInputs": 0, "entriesFromProtectedInputs": 0, "unclassifiedPackages": 0 },
  "logTail": "extract.log 마지막 N줄",
  "excluded": ["자산 본문", "키 본문", "사용자 절대 경로 상위 부분"]
}
```

## 4. 구현 순서 (각 단계 독립 검증 가능)

1. `probeGame`에 확장자 분포와 미인식 파일 표본(확장자별 크기 상위 N개, 헤더 64바이트)을 추가하고 probe 요약을 디스크에 남긴다. 기존 `sources`·지문 계산은 바꾸지 않는다.
2. `GameImports`에 진단 묶음 작성기를 두고 실패 경로 세 곳(작업 전 예외, 워커 종료 코드≠0, 결과 수용 예외)에서 호출한다. 요청은 민감 값을 뺀 사본으로 보존한다.
3. 워커 실패 줄에 `phase`를 추가한다. 기존 `code`는 유지한다.
4. 보호 컨테이너 입력 수 대비 항목 수 대조로 "성공했지만 0개"를 표시한다(실패로 바꾸는 것이 아니라 진단 표시).
5. Unity/AnimeStudio 경로의 입력별 판독 상태를 `archive-diagnostics`와 같은 모양으로 남긴다.
6. 그 위에 LLM 어댑터(API, 사용자 opt-in, 전송 미리보기)를 얹는다.

검증 입력: 기존 실패 사례(ZZZ 일반 스캔 0개, Unreal 키 누락) 각 1건으로 묶음 생성 후 내용 확인.
