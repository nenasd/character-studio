# HIT2 장비·코스튬·등급 분류의 원본 근거

## 결론

현재 원본에서 검증한 선택 목록은 **직업 외형**, **코스튬 모델**, **무기 모델**이다. 직업 외형을 갑옷 장비 아이템으로 이름만 바꾸면 안 된다. 실제 장비/방어구 아이템 ID → 착용 모델 → 아이템 희귀도/공식 한글 등급을 연결한 원본 테이블 조인은 이번 조사 범위에서 확립하지 못했다.

`catalog/hit2-equipment-evidence.json`은 확인한 분류와 미확인 필드를 구분한다. `officialItemId`, `itemRarity`, `localizedRarityName`은 null이며 `rarityMappingVerified:false`다. 재현 스크립트는 `catalog/discover-hit2-equipment.cjs`다. 원본 게임은 실행하거나 변경하지 않았다.

## 현재 목록은 다섯 개 제한인가

카탈로그 데이터는 외형 453개(직업 Class 383 + Grade8 특수 Class 6 + Skin 64)이며 다섯 개로 잘라 저장하지 않았다. 실제 Staff 외형 경로 수는 BF 6, EF 9, HF 7, KK 12, SM 7이다. HM에는 현재 Staff 외형 경로가 없다. 특정 화면에 다섯 개만 보이는 이유는 UI 페이지/필터/기본 표시에 대한 별도 확인 사항이다. 데이터가 다섯 개로 고정되어 있다는 증거는 없다.

## 원본 경로별 정확한 의미

| 원본 경로 | 안전한 분류 | 이번에 확인하지 않은 것 |
| --- | --- | --- |
| `Art/Character/PC/{family}/Class/{class}/{variant}` | 직업 외형 모델 | 갑옷 아이템 ID·아이템 희귀도 |
| `Art/Character/PC/{family}/Skin/{variant}` | 코스튬 모델 | 공식 스킨명·상품 ID·판매 등급 |
| `Art/Character/PC/Weapon/{type}/{variant}` | 무기 모델 | 실제 장착 아이템 ID·희귀도·소켓 규칙 |
| `Art/Character/PC/Weapon/{type}/Skin/...` | 무기 스킨 모델 | 상품 ID·해금·장착 조건 |
| `Art/ETC/Dropitem/...` | 월드 드롭 표시 모델·관련 재질/텍스처 | 캐릭터 착용용 메시라는 보장 |
| `XHUI/Tex/Item/Equip/...`, `XHUI/Tex/Equipment/...` | 장비 UI 아이콘 | 동일 이름의 아이콘과 착용 모델의 ID 조인 |

장비 아이콘에는 Hat, Suit, Gloves, Pants, Shoes, Protector, TShirts, Cape, Belt, Ring, Necklace, Earring 등의 슬롯성 경로가 실제로 있다. 월드 드롭 경로에도 Suit, T_Shirt, Cape, Pants, Shoes 등이 있다. 그러나 아이콘이나 땅에 떨어진 물체의 모델을 캐릭터 착용 메시라고 단정하지 않았다.

## 제한적으로 확인한 데이터 소스

PAK 인덱스 61개 관련 mount에서 다음 원본 메타데이터 항목을 확인했다. 파싱 오류는 0개다. 수치는 에셋 파일 수이며 모두 독립적인 장비 아이템 수가 아니다.

| 구분 | 파일/에셋 항목 수 |
| --- | ---: |
| 월드 Dropitem 관련 uasset | 138 |
| 장비 UI 아이콘 관련 uasset | 2,004 |
| DataAsset/DataAsset_Unique 관련 uasset | 1,824 |
| Program 관련 원본 파일 | 28 |
| NonAsset 관련 원본 파일 | 17 |

NonAsset 경로에서 이번에 관찰한 파일은 주로 소개/공성전 영상과 커서 이미지였으며, Program 경로는 맵 테스트 및 자기장 이펙트 관련 에셋이었다. 이를 아이템 데이터베이스로 취급하지 않았다. DataAsset 이름에는 WeaponEnhanceFXData, BoneScaleTable, 무기 스킬 이펙트 등의 항목도 포함되므로 `Grade`나 `Weapon` 문자열만으로 아이템 희귀도 테이블이라고 분류하지 않았다.

원본의 작은 DataAsset 네 개를 별도로 저장하여 이름 있는 속성 태그까지 읽었다. 기록은 `reports/extraction/equipment-data-assets.json`이다.

- `EnumDataAsset`: MonsterIconMap, AchievementGradeIconMap, StatDomainItemIconMap 등 UI/콘텐츠 enum 매핑. 관찰된 `EAchievementGrade::GRADE1..5`, `ENpcGrade::NORMAL/ELITE`는 업적/NPC 범위이며 장비 희귀도가 아니다.
- `ItemTypeImageDataAsset`: `ItemTypeImageMapList`, `Empty_ItemTypeImageMap` 및 장비/무기 종류 아이콘 참조. 이번 확인에서 착용 메시·아이템 희귀도 행 조인은 확립하지 못했다.
- `PcDataAsset`: 해당 저장 객체에 명시된 속성은 비어 있었다. 이것으로 게임 전체에 데이터가 없다고 결론내리지 않았다.
- `GlobalDataAsset`: 발소리, 카메라, 부활 이펙트, 클래스 변경 이펙트 등의 전역 참조. 이번 확인에서 아이템 ID-모델-희귀도 표를 얻지 못했다.

설치 파일 `X/Content/hit2.dat`는 1,230,580바이트의 base64 텍스트였고 한 번 디코드한 922,935바이트도 36종 영숫자만 사용했다. 평문 JSON/SQLite 테이블 헤더가 아니어서 내용 구조를 확인하지 않은 채 아이템 표라고 해석하지 않았다. 런처/서버/메모리 데이터를 추측하여 채우지 않았다.

위 결과는 조사한 소스 범위에 대한 것이다. 모든 설치 파일·게임 코드에 장비 테이블이 없다는 주장이 아니다.

## GradeN의 사용 범위

원본 PC Blueprint 이름에는 `GradeN`이 실제로 존재한다. 명명된 `CharacterMesh0.SkeletalMesh` 참조로 외형 본체와 연결된 Blueprint만 근거로 사용하면 숫자 서수를 보존할 수 있다. 현재 외형 364개에 이런 `sourceGradeOrdinals` 근거가 있다.

| 외형 | 실제 연결된 Blueprint | 보존 가능한 값 |
| --- | --- | --- |
| HF / Staff / 001 | `HF_Staff_Grade3_1` | 클래스 원본 Grade 3 |
| KK / Staff / 001 | `KK_Staff_Grade1_1` | 클래스 원본 Grade 1 |
| KK / Scythe / MistMessis | `KK_Scythe_Grade3_MistMessis` | 클래스 원본 Grade 3 |

같은 모델 변형 번호 `001`도 서로 다른 Grade에 연결된다. 따라서 모델 파일 번호로 등급을 추측하면 안 된다. 또한 **클래스 Blueprint의 Grade는 아이템 희귀도가 아니다.** 일반/고급/희귀/영웅/전설/고대/신성 같은 공식 장비 등급명으로 `Grade1..8`을 임의 치환하지 않는다.

추천 표시:

- 직업 외형의 보조 정보/필터: `원본 클래스 Grade 3`처럼 출처 범위를 표시.
- 실제 장비 희귀도: 원본 아이템 조인이 검증될 때까지 `미확인`.
- 여러 원본 Blueprint 등급이 같은 본체를 가리키면 배열을 보존하고 단일 등급으로 축약하지 않는다.

## 공통 MMO 어댑터에 필요한 계약

다른 게임에도 UI를 재사용하려면 카테고리를 원본에서 확인한 의미로 선언해야 한다. 최소한 `class-appearance`, `costume-model`, `weapon-model`, `weapon-skin-model`, `equipment-item`, `equipment-icon`, `world-drop-model`, `unknown`을 구분할 수 있어야 한다. 엔진이 같다는 이유로 한 게임의 장비 슬롯이나 등급표를 다른 게임에 복사하지 않는다.

실제 `equipment-item`을 지원하는 어댑터는 아이템 원본 ID, 슬롯, 착용 모델 연결, 원본 rarity 코드 및 표시명 출처, 종족/직업 제약, 소켓/부착 규칙의 근거를 함께 제공해야 한다. 미확인 필드는 null로 남기고 지원 기능을 명시한다. 오딘 같은 추가 게임의 구체적인 추출/분류 지원은 그 게임 원본으로 별도 검증해야 하며, 이번 HIT2 조사 결과가 해당 게임 지원을 증명하지 않는다.

현재 HIT2에서는 `직업 외형 / 코스튬 / 무기 모델`을 정확하게 표시하고, 검증되지 않은 방어구 아이템별 희귀도 목록은 데이터가 확인될 때까지 확정된 기능으로 보이지 않게 하는 것이 적절하다.
