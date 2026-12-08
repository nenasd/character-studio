# HIT2 MistMessis 머리카락 원본 연결 근거

## 재현 작업

작업 `local-assets/jobs/hit2-0399953d-19f9-4e80-b064-91e169aec1b5`는 `hit2:KK:class:Scythe:MistMessis`를 선택했다. 기존 결과의 `hairAsset`은 null이고 메시/스킨은 각각 1개였다. 이는 BF/EF 외형이 아니라 실제 내부 계열 **KK**의 MistMessis다.

기존 추출기는 외형의 `Hair/` 하위 폴더만 검색했다. 이 외형의 전용 폴더에는 본체, 재질, 텍스처만 있고 실제 헤어는 계열 공용 경로에 있었다. 다만 전용 폴더가 없다는 사실만으로 다른 모든 외형의 머리카락이 없다고 판정해서는 안 된다. 머리카락이 본체에 포함되거나 공용 에셋을 원본 컴포넌트가 참조할 수 있기 때문이다.

원본 몸체 glTF의 재질은 `PC_KK_Face_001_MI`, `PC_KK_Class_Scythe_MistMessis_Skin_MI`, `PC_KK_Class_Scythe_MistMessis_MI`이고 hair라는 이름의 뼈는 없었다. 몸체 덤프에는 `Sockets[0]`가 기록되었다. 이것만으로 원본 게임의 전체 외형 구성·스켈레톤 소켓 부재를 결론내리지 않았다.

## 공용 헤어 후보와 실제 참조의 구분

인덱스에서 계열별 공용 `Hair/001/SKEL/PC_{family}_Hair_001_SKEL.uasset`가 6개 발견되었다. 같은 계열에 있다는 이유만으로 공용 헤어를 기본 부착하는 것은 금지했다. 이들은 기본적으로 `sharedHairEntries` 및 각 외형의 `componentPlan.hair.candidates`에 들어가는 **미확정 후보**다.

KK 공용 후보는 다음 실제 원본이다:

```text
/Game/Art/Character/PC/KK/Hair/001/SKEL/PC_KK_Hair_001_SKEL.uasset
```

UModel의 제한적인 `-list '*PC/KK/Hair/001/SKEL/*'` 조회에서 이 파일의 `SkeletalMesh` 타입을 확인했다. 증거: `reports/extraction/hair-kk-common-probe.json`. 이것은 메시 타입 확인이며 MistMessis와의 연결 확인과는 별도다.

## MistMessis의 명명된 원본 컴포넌트 참조

원본 PC 블루프린트의 폴더 철자는 `Blueprints`가 아니라 **Bluprints**다:

```text
/Game/Bluprints/Character/PC/KK/Scythe/KK_Scythe_Grade3_MistMessis.uasset
```

UModel 목록에서 export 12 `CharacterMesh0`, export 13 `HairMeshComponent0`, export 21 `HairWingsAnimComponent0`를 확인했다. HairMeshComponent0의 클래스는 `XFieldCharacterSkeletalMeshComponent`다. UModel은 이 게임 커스텀 컴포넌트의 `-dump`를 지원하지 않으므로 단일 블루프린트를 `-save`로 별도 저장한 후 정적 테이블과 이름 있는 속성 태그를 읽었다. 게임은 실행하지 않았다.

초기 넓은 PC 블루프린트 목록 조회는 출력 버퍼 한도 때문에 불완전했다. 최종 근거는 해당 결과를 전체 분석으로 취급하지 않고, 이후 MistMessis 하나로 좁힌 목록·저장·직접 파싱 결과만 사용한다. 원본 저장 사본 `extraction/UmodelSaved/`는 버전 관리에서 제외했다.

정적 재현 스크립트: `extraction/inspect-mist-hair-reference.py`.
전체 결과: `reports/extraction/hair-mist-reference.json`.

| HairMeshComponent0의 실제 속성 | 원본 직렬화 값 |
| --- | --- |
| `SkeletalMesh` (`ObjectProperty`) | FPackageIndex `-56` → `PC_KK_Hair_001_SKEL` |
| `OverrideMaterials` (`ArrayProperty<ObjectProperty>`) | `PC_KK_Hair_001_MI` 1개 |
| `AnimClass` (`ObjectProperty`) | `PC_KK_Hair_AnimBP_C` |
| `AttachParent` (`ObjectProperty`) | export 참조 `13` → `CharacterMesh0` |

`SkeletalMesh` 속성 태그는 컴포넌트 payload +29, 실제 값은 **+54**에 있다. export 13의 직렬화 위치는 14,453, 크기는 140바이트다. uasset 헤더는 12,187바이트이고, 이름 165개·import 81개·export 34개가 있다. import `-56`의 클래스는 `SkeletalMesh`이며 전체 경로는 다음과 같다:

```text
/Game/Art/Character/PC/KK/Hair/001/SKEL/PC_KK_Hair_001_SKEL.PC_KK_Hair_001_SKEL
```

이것은 같은 계열이라는 추정이나 단순 문자열 검색만의 결과가 아니다. **HairMeshComponent0의 명명된 SkeletalMesh 속성**에서 import 테이블을 따라 해석한 정적 참조다. 패키지 버전 값이 0이어서 UModel이 `[Unversioned]`라고 표시하지만 이 컴포넌트의 속성 데이터에는 이름 있는 `FPropertyTag`가 보존되어 있었다.

원본 저장 사본의 SHA-256:

- uasset: `833deb7d6a6af36818a5170338eb2c2415945e424aa4cb0dc91be654cdda7ea0`
- uexp: `f5720fdb637108d3cd2b639bcabe1b3a7f5f0173281c80bcabf13c56d15c9815`

이는 일반 파일 파서/UModel 관찰 근거다. REA 네이티브 디컴파일이나 실행 관찰 증거로 표시하지 않는다.

## 남아 있는 부착 한계

이 컴포넌트에는 명시적인 `AttachSocketName` 태그가 없었다. 템플릿 참조는 `/Script/X.Default__XFieldCharacter.HairMeshComponent0`로 네이티브 기본 객체에 연결된다. 따라서 원본 기본 소켓, 상속된 위치/회전, 실행 중 오버라이드는 이번 정적 검사에서 확정하지 않았다.

머리카락 **에셋 및 재질 선택**은 위 원본 참조로 확정할 수 있다. 실제 뷰어에서 머리에 부착한 위치와 애니메이션 중 움직임은 별도 렌더링 검증이 필요하다. 기존 뷰어의 head 로컬 부착 규칙이 원본 네이티브 기본값과 정확히 같다고 주장하지 않는다.

## 카탈로그 변경

`catalog/discover-hit2.cjs`와 생성 데이터 `catalog/hit2-discovery.json`에 다음을 추가했다.

- `sharedHairEntries`: 계열별 공용 헤어 메시 후보 및 확인 상태.
- 기존 `hairCandidates`: 전용 외형 폴더의 후보만 유지한다.
- `hairDiscovery`: 전용 후보, 공용 옵션 ID, 폴더 부재만으로 누락을 판정하지 않는다는 표시.
- `componentPlan.hair`: `status`, `candidates`, `selectedAsset`, `sourceCompositionVerified`를 제공한다.

전용 후보가 하나인 외형은 경로 기반 `exact`, 여러 후보 또는 공용 후보만 있는 외형은 `candidates`로 표시한다. 경로 기반 exact에는 `sourceCompositionVerified:false`가 남는다. 현재 어떤 외형도 기하 확인 없이 `embedded`로 지정하지 않았다.

후속 조사의 범용 스캐너는 `CharacterMesh0.SkeletalMesh`와 `HairMeshComponent0.SkeletalMesh`를 직접 읽고, 두 참조가 모두 실제 `SkeletalMesh` import에 연결되는 경우에만 외형 본체 경로로 조인한다. 숫자 외형과 Blueprint Grade 이름을 추측해 연결하지 않는다. 원본 재질 override와 블루프린트·속성·import 인덱스·바이트 오프셋·증거 해시도 함께 기록했다. 같은 계열이라는 이유만으로 자동 선택하지 않는다.

## HF/Staff/001 및 범용 메타 스캔

추가 보고된 `HF / Staff / 001`은 `/Game/Bluprints/Character/PC/HF/Staff/HF_Staff_Grade3_1.uasset`의 본체 속성에 정확히 연결된다. 같은 Blueprint의 HairMeshComponent0는 `/Game/Art/Character/PC/HF/Hair/001/SKEL/PC_HF_Hair_001_SKEL.uasset`를 참조한다. 따라서 파일명 `Grade1`을 가정했다면 이 연결을 놓친다.

`KK / Staff / 001`은 `KK_Staff_Grade1_1.uasset`에서 KK 공용 Hair001을 참조한다. EF/Staff001, SM/Staff001도 각각 자기 계열의 공용 Hair001 참조를 확인했다. 현재 카탈로그에는 HM의 Staff 직업 외형이 없어 이를 임의로 만들어 연결하지 않았다.

재현:

```powershell
# 모델 본문이 아니라 작은 원본 Blueprint 메타데이터만 저장
node extraction/probe-umodel.cjs -save "*Bluprints/Character/PC/HF/Staff/*"
py -3 extraction/scan-hit2-hair-blueprints.py --saved extraction/UmodelSaved --out reports/extraction/hair-blueprint-bindings.json
node catalog/discover-hit2.cjs
```

Staff 우선 확인 후 6개 계열 PC Blueprint 메타데이터를 같은 방식으로 확장했다. 총 저장 데이터는 약 21MB이며 모델·텍스처 본문을 전량 추출하지 않았다. 총 1,044개 패키지를 고려했고, Body/Hair 두 컴포넌트가 없는 81개는 제외했다. 963개 Blueprint의 명명된 속성을 해석해 직접 body-hair 연결 866건을 확인했으며 파싱 오류는 0개다.

최종 카탈로그 외형 453개 중 **413개**는 원본 참조로 `sourceCompositionVerified:true`, 나머지 40개는 미확정 후보로 남았다. 확정 수는 HF 81, KK 76, EF 72, HM 71, BF 61, SM 52다. 같은 계열이 아닌 헤어를 자동 연결한 사례는 없다.

같은 본체에 여러 원본 Blueprint가 서로 다른 헤어 메시를 지정한 8개 외형은 `candidates`와 `selectedAsset:null`로 남겼다. 메시가 같아도 재질 override의 명시가 일치하지 않는 27개 외형은 `materialOverrideAgreement:false`이며 `sourceBindings`에 각 Blueprint의 원본 재질 목록을 보존했다. 빈 override와 명시된 기본 재질의 차이도 포함하므로 이는 실제 색상이 다르다고 확정한 수가 아니다. HF/Staff001 및 KK/Staff001의 재질 참조는 일치한다.

이 결과는 정적 기본 구성 확인이다. 실제 머리 부착 위치·모션 재생 및 원본 네이티브 기본값은 부모 뷰어 하네스에서 별도로 검증해야 한다.

## 권장 자동 연결 규칙

1. 원본 블루프린트/컴포넌트의 `SkeletalMesh` 참조가 확인되면 해당 메시와 `OverrideMaterials`를 우선한다.
2. 전용 외형 폴더의 유일한 헤어 메시를 경로 근거로 선택한 경우, 원본 구성 참조 확인과 구분해 기록한다.
3. 공용 헤어의 존재만 확인한 경우에는 자동 부착하지 않고 후보 선택과 미확정 표시를 제공한다.
4. 전용 폴더가 없다는 이유만으로 누락이나 내장 헤어를 단정하지 않는다. 본체 기하/재질 및 원본 컴포넌트를 함께 확인한다.
5. 별도 헤어를 읽었어도 메시 정점 수, 스킨, 텍스처, 부착 위치와 모션 중 자세를 확인해야 외형 구성을 검증했다고 표시한다.
