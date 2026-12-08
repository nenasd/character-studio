# 공통 Unity 질감 입력 복원 — 0.1.52

게임명·캐릭터명·파일 접미사로 채널을 정하지 않는다. 헬렌은 원본 계산과 실제 뷰어 적용을 검증하는 사례다. 피부·헤어·얼굴 조명·장면 재현을 모두 해결했다는 변경이 아니다.

## 수집과 자원 보호

일반 Unity 워커가 원본 material ID/키워드, Shader의 직렬화 원본 해시·바이트코드 컨테이너·바인딩·패스 상태·속성의 Toggle 선언을 출력한다. `enrich-unity-shaders.py`가 기존 디코더를 재사용해 schemaVersion 3 증거를 작성한다. 1/2 증거도 계속 읽는다. 원본 texture settings에서 주소 모드·필터를 전달한다.

일반 디코더는 Windows Job Object 최대2GiB, 입력 envelope128MiB, raw shader64MiB, 증거 복원96MiB 한도를 사용한다. 이전 네이티브 워커의 process/heap 한도는 유지한다. 크기를 넘는 데이터와 미지원 형식은 증거 미회수 사유를 남기며 후보를 조용히 잘라내지 않는다. Type-tree 없는 material keyword reader는 검증된 Unity2019 헤더에 제한된다. 다른 레이아웃은 미검증이다.

## 후보·패스·런타임 상태

- 활성 material global keyword도 요구하고, `Toggle(KEY)` 속성으로 소유권이 확인된 keyword는 비활성 상태까지 적용한다. 소유권이 불명확한 runtime global을 원본에서 꺼진 것으로 단정하지 않는다.
- 재질 입력은 정적 뷰어를 위해 원본 순서상 지원되는 첫 전면 색상 패스를 기준으로 한다. 컬링·RGB 쓰기·블렌드·단일 color target을 검사한다. 보조 패스의 상수 AO와 본체의 맵 AO를 같은 재질 식으로 합의시키지 않는다. 선택 ID와 뷰어 정책을 provenance에 남긴다. 원본 렌더 파이프라인의 실제 pass 호출 순서를 복원한 것은 아니다.
- PBR·노멀·AO는 선택 패스의 관련 변형 모두가 동일한 식을 제공해야 적용한다. 미해석 관련 변형·실패·계산 불일치는 보류한다. 추적 오류가 났다고 해당 변형을 합의에서 빼지 않는다.
- 출력 알파/coverage는 **직렬화 material keyword의 기본 변형**을 사용한다. 미확정 runtime global 이펙트는 이 정적 기본 외형에 켜지 않는다. 이는 뷰어 정책이며 원본 실행 상태 복원이라고 부르지 않는다. 완전히 선택된 기본 변형이 하나라면 그 전체 계산을 검증하며 임의로 두 개 이상의 중복 프로그램을 요구하지 않는다. 구형 증거의 미확정 분기 미리보기는 기존 다중 프로그램 합의를 유지한다.

## 계산과 출력

- SM4 일반 `sample` 및 기존 indexed sample을 읽는다. source TexEnv scale/offset의 대응 ST와 제한된 affine UV를 추적한다. 변형 좌표의 scale/offset/V 변환을 베이크에 유지한다. 시선·조명에 의존하는 UV는 정적 맵으로 강제하지 않는다. vertex stage에서의 실제 varying 원점·tangent basis는 별도 검증 범위다.
- 배율 이름 없이도 centered XY → dp2 → min → 1-minus → positive sqrt 순서로 노멀 경계를 확인한다. 단순히 Bump라는 이름만으로 normal에 연결하지 않는다.
- 전역 Metallic 파라미터 없이도 dielectric complement/F0 조합으로 금속성을, GGX 분포의 명시적 제곱/분모 경계로 제곱 전 거칠기를 회수한다. 등록된 형태와 다른 계산은 추측하지 않는다.
- 순수 SH 간접광에 곱해진 mask가 직접광에 더해지는 경계에서 AO를 회수한다. 이미 직접광과 합쳐진 결과의 최종 tint는 AO로 취급하지 않는다.
- source blend와 기본 fragment alpha를 glTF BLEND/MASK/OPAQUE로 전달한다. RGB mask의 Unity 비트 배치(R8/G4/B2/A1)를 따른다. 합의된 원본 depth-write 상태도 전달한다. 텍스처 알파를 곧바로 cutout으로 바꾸지 않는다.
- 주소 모드가 다른 같은 이미지의 슬롯은 별도 sampler를 갖는다. 기본 색상과 alpha 베이크의 주소 모드를 맞춘다. AO와 normal·metal/rough는 선형 데이터다. 이미지 원본 크기를 임의 축소하지 않는다. 상수 입력의 파생 맵은 원본 이미지와 구분한다.

## 이번 범위 밖

0.1.53에서 [공통 재질 합성·정적 출력](common-material-compositing.md)을 추가했다. 눈의 합성 계수와 정적 곱셈 출력 일부를 처리하지만 광원 의존 눈 RGB와 원본 렌더 파이프라인 전체는 미완료다. 아래는0.1.52 시점의 범위이며 새 검증과 구분한다.

헤어 반사 신규 복원, 얼굴 BlendTex 조명, 스타킹의 시선별 색상, 눈 전용 합성, RampMap 전체 응답·원본 환경·후처리는 미완료다. 비활성 detail/glitter/MatCap/산란을 강제하지 않는다. 현재 PNG와 원본 포맷·HDR 정밀도·최고 저장 밉의 동등성 전체를 인증하지 않는다. 임의 프로그램 해시를 생산 분기로 사용하지 않는다.

## 검증

`npm run test:packed-inputs` 및 전체 JS 단위 검사는 독립 합성 입력으로 물리 경계·negative 사례·좌표·keyword 소유권·보조 패스·alpha·sampler를 검사한다. 원본 형식/렌더러 회귀는 기존 native harness를 유지한다. 실제 앱 경로의 헬렌 재추출·GPU 결과는 `reports/gf2-material-fix/`에 기록한다. 다른 게임 저장 패키지의 뷰어 회귀는 새 재추출 성공이나 인게임 동등성 인증이 아니다.
