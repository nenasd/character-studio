# 공통 재질 합성과 정적 출력 — 0.1.53

0.1.54에서 [선형 HDR 중간 합성과 최종 출력](common-postprocessing.md)을 추가했다. 아래의 현재 렌더 타깃 제약은0.1.53 시점이다. 새 경로도 원본 게임 파이프라인 전체를 복원했다는 뜻은 아니다.

생산 코드에서 게임명·캐릭터명·파일 접미사·원본 해시로 합성이나 색 공간을 선택하지 않는다. Unity는 원본 증거를 수집하는 어댑터이며, 뷰어는 엔진과 무관한 `studioBlend` 계약을 읽는다. Unreal 등 다른 엔진도 같은 계약을 출력할 수 있지만 이번 변경에서 다른 엔진의 새 합성 추출까지 구현한 것은 아니다.

## 원본 근거

`UnityTextureHeader.cs`는 표준 release Unity 2017.3 이상~2023.2 미만 Texture2D의 앞부분만 최대16KiB 읽고 위치를 복원한다. 이름·크기·포맷·밉·기존 sampler 값이 파서 결과와 일치해야 colorSpace와 U/V 주소 모드를 채택한다. 미지원 버전·Tuanjie·editor·불일치는 미확정으로 남긴다. 색상1은 sRGB,0은 선형이다. 전체 이미지·밉·HDR 정밀도를 인증하는 검사가 아니다.

`unity-texture-evidence.mjs`가 일반/전용 수집 결과를 같은 방식으로 정규화한다. 검증된 선형 BaseMap도 선형으로 유지한다. 같은 이미지라도 필터나 주소 모드가 다르면 sampler를 분리한다. 파생 맵에도 필터·주소 모드를 전달한다. 원본 해상도를 자동 축소하지 않는다.

## 엔진 중립 합성

`studioBlend` version1은 RGB/alpha 각각의 source factor, destination factor, operation과 depthWrite를 저장한다. 덧셈·곱셈·스크린·빼기·min/max를 지원한다. RGB 전용 쓰기는 목적지 알파를 보존한다. One/One을 SrcAlpha/One으로 대체하지 않는다. 미지원 enum, 미확정 속성 override, alpha-to-coverage와 기본 변형 불일치는 자동 적용하지 않는다. 원본 alpha가 필요한 경우 실제 복원이 확인돼야 한다.

`applySourceMaterialPasses`는 같은 메시의 원본 추가 재질 슬롯 순서를 유지한다. 독립 GPU 검사는 불투명 기본 재질→곱셈→덧셈의 결과를 `(base*mul)+add`와 대조한다. 카메라·메시·원본 실행 파이프라인 전체의 투명 정렬을 복원했다는 뜻은 아니다.

## 정적 fragment 출력

선택한 기본 색상 패스의 모든 관련 기본 변형에서 완전한 RGBA 식이 같고 discard가 없어야 정적 출력으로 적용한다. 동적 광원·시선·미해석 변수는 unknown을 유지한다. 사용한 텍스처 모두에 검증된 색 공간·sampler·UV0·LDR transport 근거가 필요하다. Half/Float/미확정 포맷은 이 경로에 넣지 않는다. 계산 결과가 0~1을 넘는 경우 클리핑한 이미지를 원본이라고 적용하지 않는다.

완전한 정적 RGBA는 선형 PNG와 unlit 재질로 전달한다. 이전 PBR 재조명 입력은 제거하고 감사 기록에 superseded로 보존한다. 해당 기본 출력이 사용하지 않는 원본 텍스처는 누락으로 세지 않고 별도 상태로 기록한다. 원본 material snapshot은 계속 보존한다. 정적 전체 출력이 없는 재질은 기존 물리 재질 복원을 유지한다.

## 실제 검증과 한계

GF2 헬렌을 기존 앱의 공통 추출 경로로 새로 추출했다.16개 원본 재질 중16개 합성 상태,1개 완전한 정적 곱셈 출력이 복원됐다.8개 PBR·8개 normal·12개 AO 입력은 유지됐다. 원본 기하·골격 보존, 실제 runtime unlit·선형 맵·합성 상태는59개 검사로 확인했다. 가산 눈 재질의 광원 의존 RGB는 여전히 뷰어 근사이며 정적 출력으로 표시하지 않는다.

현재 합성은 **뷰어의 현재 렌더 타깃**에서 수행된다. 원본 Unity HDR/선형 중간 버퍼·장면·톤 매핑·후처리를 재현하지 않았다. 독립 linear RGBA8 GPU 검사의 수식 통과를 원본 프레임버퍼 동등성으로 확대하지 않는다. 얼굴 BlendTex 조명·시선별 스타킹 색상·헤어 반사 신규 구현은 미완료다.

실제 결과는 `reports/common-blend/`에 있다. 이전0.1.52와 원본 검증 패키지는 보존한다. 기존 저장 패키지에는 원본에 없던 새 근거를 소급해 만들어 넣지 않으며 새 변환 결과를 사용해야 한다.

## 재현 명령

- `node --test tests/source-blend.test.mjs tests/unity-static-output.test.mjs tests/unity-materials.test.mjs`
- `.cache/dotnet-sdk/dotnet.exe run --project tests/native-texture-header/TextureHeader.csproj -c Release`
- `node harness/blend-gpu.mjs` — 독립 GPU 수식9개
- `node harness/common-blend-viewer.mjs` — 새 실제 패키지와0.1.52 비교
- `node harness/render-quality.mjs` — 네 게임 저장 패키지 회귀
- `node harness/model-loading-safety.mjs` — 자원 보호14개

다른 게임 저장 패키지 회귀는 그 게임의 새 추출·모든 셰이더 지원 인증과 구분한다. 대규모 모션 조사는 이 검증에 포함하지 않는다.
