# Character Studio — AI 작업 가이드

이 문서는 다른 AI가 사용자의 요청을 받아 로컬 게임 에셋을 조사·추출하고 이 뷰어에서 검증할 때 먼저 읽는 안내서다. 임의 게임 설치 폴더를 전부 자동 인식하는 완성된 추출기는 아니다. 확인한 원본과 실제 실행 결과를 근거로 지원 범위를 판단한다.

## 1. 현재 구성과 작업 위치

- 프로젝트: `F:/HIT2/character-studio`.
- HIT2 원본 PAK: `F:/HIT2/X/Content/Paks`.
- ZZZ 원본 설치: `F:/ZenlessZoneZero Game` (현재 인덱스는 3.3.0).
- 뷰어: Electron + Three.js. 게임별 해석은 추출기에 두고 뷰어에는 공통 `.charpack`을 넘긴다.
- `Start Character Studio.cmd`로 최신 빌드를 시작한다. 0.1.1 빌드는 `release/0.1.1/`에 있다. 열려 있던 이전 앱에는 소스 수정이 자동 반영되지 않는다.
- 이 문서만 EXE와 함께 있어도 뷰어 사용 안내를 읽을 수 있지만, 새 추출에는 작업 폴더의 도구·인덱스·Python·원본 설치 파일이 필요하다. 경로가 다르면 실제 파일부터 확인한다.

설치 파일은 읽기 전용으로 취급한다. 추출 결과·캐시·로그는 작업 폴더에 둔다. 게임 프로세스 실행/연결은 이 파이프라인에 필요하지 않다. 로그·LocalStorage·계정 정보 등 에셋과 무관한 파일을 조사하지 않는다. 로컬 키 파일의 값은 콘솔·문서·패키지에 출력하지 않는다.

## 2. 재사용 도구와 실행 환경

- HIT2: djhaled UEViewer/UModel build 1628, UE4.25 glTF/PSA 내보내기 + `tools/prepare-hit2.py`.
- ZZZ: AnimeStudioUltimate v1.7.0의 로더/ModelConverter/ACL 디코더 + `tools/unity_gltf.py`. 소스와 참조 맵은 `extraction/zzz` 참고.
- Python: `py -3`, 프로젝트 로컬 pythonnet 및 Pillow 사용. .NET 런타임과 vendor DLL은 기존 로컬 구성을 확인한다.
- C 드라이브 여유 공간이 작을 수 있다. `TEMP`, `TMP`, Electron/빌더 캐시는 프로젝트 `.cache` 안으로 지정한다.
- REA 설치 경로가 필요한 경우 현재 PC에는 `D:/OVER/tools/rea/node_modules/rea-agents`가 있다. 기본 소스 코드 수정에는 REA를 억지로 쓰지 않는다. 게임 바이너리 분석이 필요하면 설치된 reverse-engineer-anything 스킬을 먼저 읽는다.

## 3. 캐릭터·장비·등급을 구분한다

`catalog/hit2-discovery.json`, `catalog/zzz-discovery.json`이 기존 원본 인덱스다. 파일명 후보와 게임에서 선택 가능한 항목을 동일시하지 않는다.

HIT2 현재 분류는 **직업 외형 / Costume / Equipment 후보**다. 직업 외형 389개, 코스튬 64개, 무기 모델 407개가 색인돼 있지만 실제 방어구 아이템 전체를 복원한 목록이 아니다. 본체/무기 메시가 없는 후보도 포함돼 있다. UI가 보여주는 수는 현재 체형·직업 필터에 따라 달라진다. 5개로 제한한 코드가 아니다.

장비 등급은 원본 아이템 테이블과의 연결이 확인되기 전까지 `unknown / 미확인`이다. `Grade3`, `001`, 폴더 순서 등을 일반/희귀/영웅 등급으로 추측하지 않는다. 직업 Blueprint의 Grade는 별도 클래스 코드다. 일반/고급/희귀/영웅/신성 폴더는 요청된 분류 틀이며, 게임의 전체 등급 순서·매핑을 검증했다는 뜻이 아니다.

공통 계약과 향후 다른 MMORPG 어댑터는 `desktop/inventory.cjs`, `docs/inventory-adapters.md`를 참고한다. 어댑터는 원본 ID, 분류, 등급의 근거, 슬롯, 부품 참조, 준비 recipe를 제공한다. Odin 어댑터는 아직 구현되지 않았다. UI만 추가하고 새 게임을 지원한다고 표시하지 않는다.

## 4. HIT2 선택 추출

프로젝트 루트에서 실행한다. ID는 카탈로그에 있는 값을 사용한다.

```powershell
node tools/extract-hit2-entry.cjs --entry hit2:HF:class:Staff:001 --output local-assets/HIT2-HF-Staff-001.charpack
node tools/extract-hit2-entry.cjs --entry hit2:KK:class:Staff:001 --output local-assets/HIT2-KK-Staff-001.charpack
node tools/extract-hit2-entry.cjs --entry hit2:HF:skin:Maid_A --class-code Bow --output local-assets/HIT2-Maid-Bow.charpack
```

기본은 같은 체형의 NonBattle 전체 + 해당 직업 전체 + 선택 코스튬의 해당 직업 전용 모션이다. HF Staff 64개, KK Staff 63개를 실제 준비했다. 예전의 최대 12개 제한은 기본 정책에서 제거했다. `--max-motions`는 명시적인 부분 추출용이며 부분 추출을 전체라고 보고하지 않는다. 실제 Walk/Dance 클립이 없는 경우 다른 클립을 이름만 바꾸거나 합성하지 않는다.

외형 폴더 아래 Hair만 찾지 않는다. 공용 Hair가 원본 Blueprint의 `HairMeshComponent0.SkeletalMesh`에서 연결될 수 있다. `extraction/scan-hit2-hair-blueprints.py`, `docs/hair-source-evidence.md`를 참고한다. 현재 453개 외형 중 413개는 body–hair 정적 연결이 확인됐고, 나머지 40개는 미확정 또는 상충 상태다. 확인된 원본 참조만 자동 선택한다. 공용 후보를 사용자가 선택했다면 원래 스타일 미확정 경고를 유지한다. 소켓 기본값·런타임 변경·최종 위치는 별도 검증이다.

출력은 새 작업 폴더에서 준비·검사한 뒤 원자적으로 게시한다. 실패한 결과를 정상 패키지로 발행하지 않는다. `local-assets/jobs/.../logs`, `component-plan.json`, `extraction-report.json`을 확인한다.

## 5. ZZZ 선택 추출

```powershell
node tools/extract-zzz-entry.mjs --character Anbi --variant default --output local-assets/ZZZ-Anbi.charpack
node tools/extract-zzz-entry.mjs --character Burnice --variant default --output local-assets/ZZZ-Burnice.charpack
node tools/extract-zzz-entry.mjs --character Ellen --variant OnCampus --output local-assets/ZZZ-Ellen-OnCampus.charpack
```

`--dry-run`으로 선택 계획을 확인할 수 있다. PathID는 64비트 정수이므로 JS/JSON 경계에서 **10진 문자열**로 보존한다. 같은 Animator 이름이 여러 CAB/블록에 반복될 수 있으므로 이름만으로 고르지 않는다. Actor + Avatar + 실제 메시 블록 + CAB 의존성을 준비한다. 이름에 LOD3/HairShadow만 있는 프록시를 본체로 사용하지 않는다.

기본 모션은 해당 sourceBindings의 전체 원본 목록이다. 6/7개 샘플 선택과 16개 상한은 제거했다. 앤비 134개, 주후후 132개가 현재 인덱스에서 발견된다. 새 게임 어댑터에도 미리 고른 몇 개만 기본 출력하는 제한을 넣지 않는다. 사용자가 부분 추출을 명시하면 `motionInventory.truncated`와 미포함 수를 보고한다. 인덱스에 없는 게임 전체 동작까지 복원했다는 뜻은 아니다.

`tools/unity_components.py`는 원본 액터 하위 Transform→Renderer→Mesh PPtr와 변환된 메시를 대조한다. Anbi의 Hair는 별도 메시이고, Ellen/Burnice는 Body_2의 일부에 머리카락이 통합돼 있다. Hair 파일 이름이 없다는 이유만으로 누락이라 판단하지 않는다. 미해결 필수 참조가 있으면 패키지 발행을 막는다.

중요 변환 계약:

- IImported Bone.Matrix는 행 벡터 형식이므로 glTF로 전치한다.
- 모프 정점은 절대 위치이므로 glTF에는 원래 정점과의 차이를 쓴다.
- ImportedSubmesh의 Face 인덱스는 지역 인덱스다. 공통 정점 accessor를 쓰는 glTF에는 **BaseVertex를 더한다**. 누락하면 Burnice처럼 뒤틀린다.
- `manifest.preparationPipeline.unityTopology === 2` 이전 캐시는 재추출한다.
- 현재 변환 스크립트의 해시도 패키지에 기록한다. 변환기 수정 시 이전 캐시를 완성된 결과로 재사용하지 않는다.
- 공유 Python/DLL 호스트를 덮어쓰지 않는다. 현재는 콘텐츠 해시별 불변 호스트를 사용한다. `WinError 32`와 모델 참조 미해결을 같은 오류로 취급하지 않는다.

`docs/zzz-catalog-evidence.md`에 원본 연결, 누락 실험, 동시 실행, 토폴로지 수정 증거가 있다. `.cache/extraction-jobs/.../extract.log`, `config.json`, `export-report.json`을 보존한다.

주후후의 클로 위치는 **미해결 항목**이다. 원본 메시·바인드·본 참조와 변환 결과는 일치하지만 뷰어에서 손과 떨어져 보이는 것이 확인됐다. 원본에는 MonoAttachPoint/BoneAdjust 등 커스텀 런타임이 있다. MonoAttachPoint의 이름→Transform 레지스트리를 부모·오프셋 규칙으로 오해하지 않는다. runtimeDependencies는 이 추가 동작의 미재현을 경고하며, 캐릭터 이름별 고정 위치·숨김으로 해결했다고 주장하지 않는다. 애니메이션 메시의 오래된 바운딩 구로 인한 컬링은 공통 렌더러에서 비활성화했지만, 이것과 무기 부착 복원은 별개의 문제다.

## 6. 부품·품질·캐시 검사

`tools/component_audit.py`는 선택한 헤어 기하, 머리 아래 부착, 완전 투명 알파, 텍스처 누락 및 원본 액터 부품 미해결을 검사한다. `component-audit.json`과 manifest의 `componentAudit`에 기록한다.

- `passed`: 명시된 부품 참조 검사 통과. 화면·원본 스타일 전체 일치의 증명이 아니다.
- `warning`: 구성 미확인, 공용 스타일 미확정 등. 완료로 위장하지 않는다.
- `failed`: 선택 부품 누락 등. 새 패키지를 발행하지 않는다.

설치본에 들어 있는 가장 높은 품질과 게임의 최상 그래픽은 다르다. 모델 LOD, 텍스처 해상도/mip, 재질·조명·VFX를 나누어 확인한다. 현재 정책은 설치 파일에서 사용 가능한 고상세 메시와 원본 해상도를 우선하며, 검사된 해상도·LOD와 미확인 범위를 보고한다. 설치본에 없는 고해상도 에셋은 복원할 수 없다. 원본 툰/UE 셰이더, 의상 물리, 공격 VFX·소리를 표준 PBR 재질로 재현했다고 주장하지 않는다.

HIT2 기본 추출은 `tools/audit-hit2-quality.py`를 실행하고 미사용 채널을 포함한 원본 내보내기 PNG를 `source-assets/textures`에 보존한다. 선언 해상도와 출력이 다르면 cooked FirstMip·실제 bulk payload를 검사한다. HF Staff의 일부 1024 선언 텍스처는 설치본에 최고 mip가 빠져 512/64가 최대 가용치였다. 알려진 가용 크기보다 작은 출력만 실패이며, 상위 mip 소실·가용치 미확정은 경고다. `manifest.quality`와 `quality-report.json`을 확인한다.

ZZZ는 선택 Texture2D의 원본 image_data(제공된 mip 포함)를 `source-textures/*.bin`과 포맷·해상도·해시 메타로 보존한다. 뷰어용 PNG는 8비트 호환 미리보기여서 RGBAHalf 같은 원본 HDR 정밀도를 그대로 표시하지 못한다. 원본 payload 보존과 화면 재현을 구분한다. 원본보다 낮은 해상도 출력이나 확인된 고상세 대안 대신 낮은 LOD 선택은 품질 게이트가 거절한다.

라이브러리의 `부품 재검사·다시 추출`로 이전 패키지를 갱신할 수 있다. 잘못된 BaseVertex 변환, 누락된 헤어, 12개로 잘린 모션 캐시를 성공 사례로 재사용하지 않는다. 캐시에는 선택한 헤어, 원본 참조와 모션 inventory/pipeline 버전을 반영한다. 수정 후 정확한 패키지 SHA-256과 화면을 다시 검토한다.

## 7. 뷰어 사용

1. `게임 라이브러리`에서 게임→캐릭터/체형·직업→직업 외형/Equipment/Costume→외형을 고른다. 장비 미확인 등급은 미확인 폴더에 남아 있다. 무기 슬롯 실제 장착은 아직 미지원이다.
2. 모션 목록에서 선택하고 배속·반복·프레임 이동을 조절한다. 뼈 이름이 맞지 않는 모션을 억지로 연결하지 않는다.
3. 관절을 골라 회전 핸들 또는 XYZ 오프셋을 쓴다. 손·발 끌기 IK는 구현되지 않았다.
4. 포즈 저장/복원은 동일 모델 파일 해시에 적용한다.
5. 보조 흔들림은 앱의 스프링이다. 원본 게임의 의상 충돌/물리와 다르다.
6. 추가 조명에서 이동 핸들을 켜고 화살표를 드래그하거나 위치 숫자를 바꾼다. 밝기·색상·켜기/끄기·초기화를 지원한다. 관절 조작을 선택하면 조명 이동 핸들이 해제된다.
7. 왼쪽 부품 검사 상태를 확인한다. 이전 버전/구성 미검사 경고를 무시하고 완성으로 보고하지 않는다.

## 8. 공통 패키징 및 검증

```powershell
node tools/pack-character.mjs --input local-assets/prepared --manifest local-assets/prepared/manifest.json --output local-assets/character.charpack
npm test
npm run test:components
npm run test:library
$env:HIT2_CHARPACK='F:/HIT2/character-studio/local-assets/HIT2-HF-Staff-001.charpack'
$env:ZZZ_CHARPACK='F:/HIT2/character-studio/local-assets/ZZZ-Burnice.charpack'
npm run harness
npm run package
npm run test:packaged
```

패키징에는 준비한 산출물만 넘긴다. 게임 설치 폴더 전체·키·대용량 인덱스를 charpack에 넣지 않는다. `docs/charpack.schema.json`, `HARNESS.md`, `docs/inventory-adapters.md`도 읽는다.

자동 검사에서 뼈가 유한하고 메시 참조가 모두 연결됐어도 화면은 뒤틀릴 수 있다. rest/대기/걷기/평타/이모트의 실제 화면을 검토한다. 합성 샘플 통과를 실제 게임 통과로 대체하지 않는다. `--require-games`는 필요한 실제 게임 검증까지 충족해야 통과한다. 원본 Walk나 원본 물리가 미제공이면 partial/blocked를 정직하게 남긴다.

최종 보고에는 바뀐 점, 실제 확인한 캐릭터/모션/품질, 실행 방법, 남은 제한, 로그·화면 경로를 적는다. 모든 모델·장비·게임을 지원한다고 확대 해석하지 않는다.

## 2026-11-01 — 0.1.53 공통 재질 합성

원본 Texture2D bounded prefix 색 공간·sampler 증거, 엔진 중립 blend 계약, static fragment RGBA→linear unlit 경로를 구현했다. source state와 source RGB/HDR pipeline fidelity를 분리한다. 게임명·캐릭터명 예외 없음. 동적 RGB·HDR transport·미확정/혼합 sampler는 정적 출력으로 강제하지 않는다. 새 모델의 기하와 골격 유지. 테스트·실행·기존0.1.52 보존 기록은 reports/common-blend/REPORT.md 및 docs/common-material-compositing.md. 신규 헤어 반사는 계속 보류한다.

## 2026-11-01 — 0.1.54 공통 HDR·후처리

원본 재질·기하·텍스처를 바꾸지 않고 선형 RGBA16F에서 합성한 뒤 최종 화면 변환하는 공통 경로를 추가했다. 뷰어 블룸·노출·톤 매핑6종·채도·대비, HDR/깊이 포맷별 MSAA 교집합, FBO 확인,256MiB 추정 후처리 버퍼 한도와 명시적 직접 출력 fallback·복구를 구현했다. 원본 설정 자동 수집이나 원본 후처리 동등성으로 설명하지 않는다. 자료는 docs/common-postprocessing.md와 reports/common-postprocessing/에 기록한다.0.1.53은 보존한다.

## 2026-11-02 — 0.1.55 원본 동적 재질·후처리 자료

원본 vertex varying 검증, 동적 RGB DAG, diffuse 전용 view tint, 원본 직접 반사 수식, 추가 UV sidecar 검증·예산, Unity 후처리 metadata 전용 원본 참조 수집을 추가했다. 게임별 분기 없이 구현했다. 전체 UV를 diffuse FBX로 내보내는 실험은 재질 그룹을 잃어 폐기하고 원본 export를 유지했다. 최신 정상 모델은 reports/appearance-features/final4/character.charpack. 얼굴 런타임 입력과 전체 원본 후처리 적용은 미완료이며 기존0.1.54 및 원본 패키지를 보존한다. `docs/source-runtime-appearance.md` 및 `reports/appearance-features/REPORT.md` 참조.

## 2026-11-02 — 0.1.56 작업 캐시 관리

게임 폴더 가져오기에 용량 확인/전체 작업 캐시 삭제를 추가했다. 등록 폴더·설정·발견 키·라이브러리와 작은 원본/기준 골격 기록은 보존한다. 메인 프로세스의 고정 대상/경로 검증/작업 배제로 정리한다. 메모리 보호는 여전히 한도 초과 중단 방식이며 전체 모션 자동 분할 처리는 미완료다. 후처리 메타데이터 요청에 sourceIndexFile을 전달하지 않던 연결 누락도 수정했다. `docs/import-cache.md` 참조.

## 2026-11-02 — 0.1.57 모션 분할·재예약

사용자는 보호 후 실제 중단을 아직 겪지 않았고 기존 과다 사용이 모션 조사였다고 확인했다. 전체 입력 크기 사전 거부를 제거하고 알려진 메모리 압력은 재예약한다. Unity CAB/16클립 FBX 분리, 공통 지연 모션·교체 해제, 스트리밍 charpack을 추가했다. 전체 실제 GF2 모션 성공 검증은 수행하지 않았다. `docs/memory-scheduling.md` 참조.
