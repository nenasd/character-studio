## 0.1.70: Source motion facts and streamed Unreal output

Unity now saves model-independent AnimationClip facts while a motion worker already has each CAB loaded. Facts contain original source identity/name, exact binding path hashes/type/property attributes and legacy transform curve paths. No game/character-name matching is introduced. Records are accepted only when parsed clip count equals the original object table count, identities are unique and the physical source is unchanged since before loading. Cache keys include source path, size, last-write ticks, serialized-file offset, CAB, source-format contract and upstream parser module revision. Corrupt/incomplete/missing/stale records return unknown and go through the original loader; ambiguous CAB references also remain candidates. A 16MiB per-record conservative budget limits only optional cache construction/storage; it never limits extraction/search or drops large sources. Cache writes are atomic and source-stamp checked. Basic model indexing still avoids AnimationClip decoding and is not slowed by a mandatory animation pass.

The new motion-index-plan uses the same current-model path identity, avatar aliases and skin articulation index as native conversion. It applies cached source facts to that model anew; direct controller/Animation references remain eligible. Unrelated proven facts can skip their CABs; unknowns remain. Even if the external candidate set becomes empty, the native worker still loads original rig/controller references once. Full/precision search bypasses cached exclusion and reloads candidates. Job results include sourceBindingPlan and progress reports cached/unknown/skipped sources. A cold cache still needs its first normal motion search; do not promise faster initial discovery or whole-game completeness.

The existing Unity source-relation planning step previously entered a full mesh/texture alias reload. It now loads dependencies using metadata types only; appearance export remains on its original complete resolution path. Per-worker rig/dependency reload and conversion of all accepted clips remain; this patch does NOT implement selected-clip native conversion or persistent native workers.

Unreal output now streams original per-bone/frame JSON through MotionSequenceWriter. Tracks are generated one bone at a time, avoiding retention of all bone sample arrays and one huge serialized JSON string. Source decoding, sample count, every translation/quaternion/scale, units, axis conversion and output schema are unchanged. Temporary files become final outputs only after complete success. This reduces intermediary allocation/copying; upstream ConvertAnims and package traversal still cost time, and dense JSON still exists. Do not describe this as sparse original-curve transport or selected-clip decoding.

The regenerable motion-bindings folder is included in cache info/clear; registered paths, keys and saved library protections remain. Checks used small inputs, not a new full-game scan or prolonged playback campaign: native motion facts (18), canonical/articulation paths (14), stream writer exact legacy bytes plus atomic failure, parent plan/empty-batch integration and temporary-cache cleanup. No actual elapsed-time ratio or whole-game peak-memory result was measured for this change. Retain the 6GiB safeguards and prior portable bootstrap fix.

Deployment: use unity-v9-motion-facts and cue4parse-v14-motion-stream. A live previous Unity worker prevented replacing its DLL; the new worker was placed in a separate runtime without interrupting that job. The new Unity runtime reuses existing source-inventory/source-asset-paths/motion-relations through validated same-slot junctions. Cache cleanup derives the current runtime from backend configuration and retains legacy cache coverage. Optional motion-fact writes are skipped when worker headroom is below 128MiB; source extraction continues.


## 2026-11-03: Production UI measurement, one GF2 original

Actual packaged 0.1.73 and current unity-v10-part-contexts completed Colphne SR0101 through automatic folder import, model extraction, motion extraction, append and representative playback. Evidence: [reports/gf2-e2e/2026-11-03T08-54-59-359Z/README.md](../reports/gf2-e2e/2026-11-03T08-54-59-359Z/README.md). Existing caches were retained. Folder-to-motion-ready was505.47s; motion stage440.17s. Reopening the identical source hit full model/motion result caches and finished6.95s. This is not a cold-cache run or a fact-cache-only speedup ratio.

The source relation plan was unresolved; binding facts covered3,487 of5,248 original units, skipped3,484, left1,761 unknown and selected1,764 candidates. Eleven adaptive worker batches produced59 compatible-path clips, no meshes/textures. One211-track clip was played and visually inspected. Whole-game animation completeness remains false. No waiting-memory or reduce-memory-batch event occurred. Observed application+workers RSS peak5.58GiB and observed native OS working-set high-water5.04GiB stayed within the stated scope; short-lived instantaneous maxima may be missed by5s sampling.

C free space decreased9.46MiB and F959.07MiB during sampling; the latter is mainly477,057,558bytes of new motion facts plus523,096,983bytes of model/motion job output. The first monitor omitted per-job intermediate sizes because of PowerShell array enumeration; full drive traces and final sizes remain valid. The monitor was fixed and a read-only six-job/164-file check passed; no missing historical samples were fabricated. Separate HIT2, cancellation/retry, cold conditions and all-clip playback remain pending.


## HIT2 실제 UI 측정 — 2026-11-03

KK Rine 원본의 19,721개 후보 조사를 완료해 338개 연결, 원본 decode 실패 0개. 신규 모션 작업 600.792초, 폴더부터 준비 621.019초. 후반 16,000→17,000개에 118.03초로 사용자 감속을 재현했다. 앱·작업기 합계 RSS 관측 최고 1.92GiB, 작업기 high-water 1.26GiB, 메모리 대기/배치 축소 로그 0개. 메모리 한도만이 병목이라는 근거는 없다.

모션 후보에는 DataTable 997개, WidgetBlueprint 2,545개 등이 포함돼 있다. 일부 후반 구간은 새 모션 출력 없이 원본 읽기 비용이 지속된다. 패키지의 비모션 export를 내용 역직렬화 전에 구조적 근거로 건너뛰는 공통 개선이 다음 대상이다. 특정 이름으로 제외하거나 임베디드/custom 모션을 누락시키지 않아야 한다. 실제 개별 패키지 소요 시간은 미계측이므로 원인별 비용을 확정하지 않는다.

첫 긴 실행 하네스는 TEST 대기 클립의 낮은 화면 변화로 실패 상태를 보존했다. 별도 캐시 보완 실행에서 정확한 DSword_Skill3의 시간·자세 변화와 재열기 12.677초를 검증했다. 완성 결과 캐시의 속도를 신규 작업 개선으로 해석하지 않는다. [결과와 계측 한계](../reports/hit2-e2e/README.md). 제품 코드·포터블 버전은 변경하지 않았다.


## 0.1.75 공통 조회 구조 개선 — 2026-11-03

Unreal v17은 게임 이름 예외 없이 개별 export의 파서 타입·상속을 판별하고, 확실한 비모션 헤더만 본문을 생략한다. 미확인 형식은 기존 해석을 보존한다. 컨테이너가 고정된 모션 작업에서는 파일 메타데이터 조회표를 한 번 재사용해 전역 목록의 반복 정렬·조회 비용을 줄인다. 패치 우선순위·동일 아카이브 payload 선택을 유지한다.

HIT2 KK Rine 신규 모션 작업 600.792→222.050초(관측 약 63% 감소), 19,721개 범위와 338개 디코딩 파일 전체 해시가 동일했다. 실제 스킬 재생과 캐시 재열기 11.063초 통과. 앱·작업기 합계 RSS 관측 피크 1.59GiB. 오딘 1개 모션 표본도 일반/신규 로더의 모든 프레임 관절 수치가 같고 범위 해제를 확인했다. 구조 검사 16개 및 단일 포터블 시작 통과. 이는 Unity 작업기 개선이나 모든 게임 인증이 아니다.

[원본 실측·한계](../reports/hit2-indexed-reads-e2e/2026-11-03T11-43-12-536Z/README.md), [공통 계약](motion-export-selection.md). 첫 목록 캐시 조건과 OS 캐시 상태는 통제된 콜드 비교가 아니므로 모션 단계 결과와 캐시 재열기 시간을 구분한다.


## 0.1.76 공통 조회와 Unity 대조

공통 SourceLookup를 두 어댑터가 공유하고 Unity의 catalog/의존 조회표를 작업 안에서 재사용한다. 실제 GF2 표본의 59개 FBX를 뷰어 로더로 파싱해 모든 트랙 시간·보간·값이 같음을 확인했다. 조회 반복 중간값은 312.4549→0.6098ms였지만 전체 실행은 283.492→315.572초였다. 후자는 여유 RAM이 더 적고 페이지 파일 할당이 증가했으며 원인은 확정하지 않았다. 전체 가속을 주장하지 않는다. 기존 사실 캐시 5,248개/미확인 0개/후보 3개 조건을 양쪽에서 유지했다. [상세와 한계](../reports/unity-shared-lookup/README.md).
