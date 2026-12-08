# HIT2 선택형 카탈로그 조사

## 확인된 범위

`reports/extraction/mounts.json`을 재사용하고 PC 관련 PAK 1,859개의 인덱스만 읽어 실제 `.uasset` 경로 12,548개를 확보했다. 인덱스 파싱 오류는 0개다. 모델 본문 전량 추출, 게임 실행 또는 게임 설치 파일 변경은 하지 않았다.

결과 데이터: `catalog/hit2-discovery.json`. 재현: `node catalog/discover-hit2.cjs`. 키는 기존의 무시되는 `extraction/local/keys.json`에서 읽으며 카탈로그에 포함하지 않는다.

| 구분 | 확인된 수 | 의미 |
| --- | ---: | --- |
| 외형 그룹 | 453 | 경로에서 묶은 Class/Skin 모델 변형 |
| 본체 후보가 있는 외형 | 452 | 파일 선택 없이 기본 본체 후보 지정 가능 |
| Class 외형 | 383 | 실제 직업/아이템 ID 매핑이 아닌 내부 Class 경로 그룹 |
| Grade8 특수 외형 | 6 | 일반 무기 직업으로 취급하지 않음 |
| Skin 외형 | 64 | 공통/테마/명명된 스킨 경로 그룹 |
| 무기 그룹 | 407 | 재질만 있는 그룹도 포함 |
| 메시 후보가 있는 무기 | 397 | `meshCandidates`가 있는 그룹 |

숫자는 게임 상점의 판매 아이템 수나 사용 가능한 장비 수가 아니다. `.uasset` 파일명과 디렉터리로 찾은 메시 후보이며 모든 그룹의 UObject 타입과 리그 호환성을 전부 검사한 것은 아니다. 데이터에 `itemMappingVerified:false`, `familyLabelsVerified:false`, `packagesAreFilenameCandidates:true`를 명시했다.

## 선택 구조

### 캐릭터 계열

실제 PC 경로에서 `BF`, `EF`, `HF`, `HM`, `KK`, `SM`의 6개 계열을 확인했다. 이번 조사에서는 게임 데이터 테이블의 공식 종족/성별/직업 명칭을 해석하지 않았다. HM/HF 등의 약어를 근거 없이 공식 한글 종족명으로 확정하지 말고 내부 코드로 표시한다.

Class의 일반 무기/동작 코드로 `Bow`, `CrossBow`, `DGun`, `DSword`, `Fist`, `FSword`, `GSword`, `Mace`, `Orb`, `Scythe`, `Staff`가 관찰된다. 추가 `Rouser` 그룹은 HM에만 있고 동명의 AnimSequence 그룹이 없으므로 일반 직업 매핑이 확정된 것으로 처리하지 않는다. `Grade8` 아래에는 Metatron, Arianrhod, Shekinah, Athena, Astraea, Uriel 같은 명명된 특수 외형이 있다.

### 외형과 스킨

Class 경로:

```text
/Game/Art/Character/PC/{family}/Class/{classCode}/{appearance}/
```

예: HF / Bow / 002. 해당 그룹의 실제 본체는 `.../SKEL/PC_HF_Class_Bow_002_SKEL.uasset`, 머리카락은 `.../Hair/SKEL/PC_HF_Class_Bow_002_Hair_SKEL.uasset`다.

Skin 경로에는 숫자형과 명명형 두 가지가 있다:

```text
/Game/Art/Character/PC/{family}/Skin/{number}/{letter}/
/Game/Art/Character/PC/{family}/Skin/{name}/
```

각 계열의 Skin 그룹 수는 BF 9, EF 10, HF 11, HM 13, KK 11, SM 10이다. 숫자형은 `001/A`, `001/B`, `001/C`, `001/E`, `002/A`, `003/A` 등이 있다. 명명형에는 `Maid_A`, `Musician_A`, `Halloween_A`, `KW`, `OGJishuka`, `OGYura`, `OGGrid` 등이 있다. 이름은 내부 에셋 표기이며 공식 아이템명·상점명·희귀도 매핑이 아니다.

Skin에는 직업 코드가 없으므로 계열과 스킨을 선택한 뒤 사용할 모션 직업을 별도로 선택하는 모델이 적합하다. 실제 스켈레톤/애니메이션 트랙 호환성은 추출 결과에서 확인한다.

### 무기

```text
/Game/Art/Character/PC/Weapon/{weaponCode}/{appearance}/
```

무기 외형에는 `001`, `G2/001`, `G3/002`, `Skin/Musician_A` 같은 중첩 경로가 있다. 메시 디렉터리는 주로 **SKELMESH**이며 캐릭터 본체의 SKEL과 다르다. `Dgun` 경로의 대소문자도 보존하되, 동작 코드 비교에서만 DGun으로 정규화한다.

무기 모델 선택과 실제 캐릭터 손에 장착하는 것은 다른 검증이다. 이번 카탈로그는 장비 슬롯, 손 소켓, 부착 위치/회전, 아이템 장착 제한을 확인하지 않았다. `equipSocketVerified:false`로 기록했다.

## 반드시 처리해야 하는 예외

- `EF/Class/CrossBow/Croia/SKEL/PC_EF_Class_CrossBow_Croia_SEKL.uasset`: 실제 파일명이 **SEKL**이다. UModel `-list`로 `SkeletalMesh`임을 확인했다.
- `SM/Class/FSword/Arnulf/..._SKELL.uasset`: SKELL 표기도 있으므로 파일명을 조합해 추측하면 누락된다.
- `EF/Class/Staff/007/`: 현재 인덱스에서 재질/텍스처만 발견했고 본체 후보가 없다. `selectable:false`다.
- 일부 스킨 그룹은 같은 폴더에 B/D 또는 A/B 본체를 함께 둔다. `bodyCandidates`를 보존하고 `defaultBody`는 경로에 대응하는 이름을 우선한다. `requiresBodyVariantChoice:true`인 항목은 앱 내부에서 별도 외형 옵션을 제공하거나 명시된 기본값으로 추출한다.
- `HM/Class/Fist/Kurt/`에는 `Warload_SKEL`과 정상 이름의 본체가 공존한다. 첫 파일을 무조건 선택하지 않고 경로와 일치하는 이름을 기본값으로 삼는다.
- 동일 family라도 AnimSequence 디렉터리 표기가 `DSword`/`Dsword`, `GSword`/`Gsword`, `FSword`/`Fsword`로 다르다. 비교는 대소문자 무시, 실제 추출 경로는 카탈로그 원문을 사용한다.
- `Skin`, `Mount`, `Gsword_Test` 같은 애니메이션 그룹을 일반 직업 메뉴에 섞지 않는다.

## 소규모 UObject 타입 검증

기존 UModel로 다음 세 패턴만 목록 조회했다. 전체 모델을 추출하지 않았다.

| 조회 | 확인된 타입 | 기록 |
| --- | --- | --- |
| HF / Skin / Maid_A의 body와 hair | 둘 다 SkeletalMesh | `reports/extraction/catalog-maid-probe.json` |
| Weapon / Bow / 001의 본체 | SkeletalMesh | `reports/extraction/catalog-weapon-probe.json` |
| EF / CrossBow / Croia의 SEKL 파일 | SkeletalMesh | `reports/extraction/catalog-typo-probe.json` |

기존 HF/Bow/002는 실제 glTF 및 원본 PSA 추출까지 검증한 별도 fixture다. 나머지 카탈로그 항목은 아직 선택 추출과 앱 로딩을 전부 통과했다고 주장하지 않는다.

## 자동 추출에 필요한 연결 규칙

1. UI는 파일 경로 대신 `id`, `label`, `family`, `classCode`, `variant`를 사용한다. 추출 요청은 ID만 보내고 백엔드가 카탈로그의 정확한 경로를 조회한다.
2. `selectable` 항목의 `defaultBody`와 `hairCandidates`를 사용한다. 본체/머리카락은 같은 외형의 `assetRoot`에 속한다. 재질·텍스처는 원본 참조를 따라가되 같은 폴더에 있다는 이유만으로 무관한 모든 리소스를 합치지 않는다.
3. 공통 모션은 `animationFamilies[family].NonBattle`, 직업 모션은 `animationSelection.classGroup`의 실제 폴더를 선택한다. Skin은 사용자가 고른 직업을 같은 family에서 찾는다.
4. 스킨 전용 동작은 `animationSelection.skinSpecificPackages`에 따로 보존한다. 예를 들어 Musician_A에는 무기별 전용 동작이 있다. 다른 family의 모션을 이름이 같다는 이유만으로 연결하지 않는다.
5. 원본 UModel 가상 경로가 필요하면 `/Game/...`를 `/X/Content/...`로 바꾼다. 패키지명은 카탈로그의 실제 문자열을 사용하며 SEKL/SKELL을 정상 철자로 수정하지 않는다.
6. 추출 후 메시·스킨·조인트 및 애니메이션 트랙을 검증하고 캐릭터 패키지로 만든다. 실제 원본 Walk가 없는 계열에서는 Run을 Walk라고 표시하지 않는다.

`animationSelection`은 이러한 선택을 돕는 인덱스이며 임의 조합의 리타기팅이나 원본 게임 장비 시스템 재현을 뜻하지 않는다.

## 선택 추출 구현 및 실제 검증

`tools/extract-hit2-entry.cjs`는 `--entry` 카탈로그 ID와 `--output` charpack 경로를 받는다. Skin은 `--class-code Bow`처럼 같은 계열의 직업 동작을 지정할 수 있다. 카탈로그의 실제 본체·머리카락 경로를 UModel에 전달하고, 기본 12개 이내의 공통/직업 원본 PSA를 선택 추출한 뒤 `tools/prepare-hit2.py`와 `tools/pack-character.mjs`를 연결한다. 무기 항목은 소켓 미검증 상태이므로 명시적으로 거절한다.

표준 출력은 JSON Lines이며 진행은 `type:progress`, 완료는 `type:result`와 `status:ready`, 실패는 표준 오류의 `type:error`다. 실패 시 종료 코드는 1이고 카탈로그/CLI 인자 오류는 2다. 키는 명령줄 값으로 보내지 않고 임시 AES 파일을 사용한 뒤 삭제한다. 준비 결과의 메시·스킨·조인트·버퍼 경계·모션 채널·이미지를 검사하고 패키지를 만든다. 이는 정적 구조 검증이며 화면 QA를 의미하지 않는다.

`prepare-hit2.py`는 기존 인자만 사용하면 기존 HF/Bow/002 기본 변환을 유지한다. `--body`, 선택적 `--hair`, `--id`, `--name`을 지정하면 다른 외형을 변환한다. 별도 머리카락은 원본 head의 로컬 공간에 연결하고, 연결이 해석되지 않으면 성공으로 처리하지 않는다.

실제 추가 외형 검증:

| 카탈로그 ID | 결과 패키지 | 정적 구조 확인 |
| --- | --- | --- |
| `hit2:HF:class:Bow:001` | `local-assets/HIT2-HF-Bow-001.charpack` | 메시 1, 스킨 1, 노드 156, 원본 모션 12, 이미지 3 |
| `hit2:HF:skin:Maid_A` + Bow | `local-assets/HIT2-HF-Maid-A.charpack` | 메시 2, 스킨 2, 노드 250, 원본 모션 12, 이미지 4 |

기존 기본 호출도 `local-assets/legacy-default-check`에서 노드 233, 원본 모션 29, 텍스처 4로 변환을 완료했다. HF에 원본 Walk가 없는 상태는 그대로 유지되며 Run을 Walk로 이름 바꾸지 않는다. 각 작업의 선택 원본 경로·검증·로그는 `local-assets/jobs/hit2-*/extraction-report.json`에 남는다.

## 남은 게임 테이블 매핑

공식 직업명/종족명/스킨명, 장비·코스튬 게임 아이템 ID, 희귀도·획득 조건·성별 제한, 슬롯별 교체 규칙 및 소켓 부착 정보는 이번 카탈로그 조사에서 해석하지 않았다. 이를 필요로 하면 에셋 카탈로그와 별도로 원본 데이터 테이블의 ID-모델 참조를 검증해야 한다. 현재 데이터는 앱에서 내부 코드 기반 외형을 선택하고 정확한 원본 에셋을 자동 추출하는 데 사용할 수 있다.
