# Unity 렌더러·스킨 연결 복원

## 처리 범위

게임 이름이나 캐릭터 이름으로 메시·재질을 붙이지 않는다. Unity 렌더러의 실제 직렬화 구조를 읽은 뒤 타입이 일치하는 원본 참조를 연결한다. 파일 안의 타입 트리를 우선하며, 타입 정보가 제거된 Unity 6.0~6.4 계열은 번들에 포함한 버전별 release 스키마로 보완한다. 스키마를 모르는 버전이나 전체 바이트 길이·필수 필드·참조 대상 타입이 맞지 않는 경우에는 추정값으로 성공 처리하지 않는다. 번들 스키마의 범위는 renderer-layouts.json의 applyFrom 이상, applyBefore 미만이다. 이것이 해당 버전 모든 자산 형식을 지원한다는 뜻은 아니다.

헤어가 몸체와 관절을 직접 공유하지 않아도 원본 부모 관절을 통해 같은 골격으로 연결될 수 있다. 선택한 스킨의 관절을 포함하는 가장 가까운 원본 상위 계층을 조사하고, 그 계층의 다른 스킨도 같은 골격에 연결되는 경우에만 조립 범위를 넓힌다. 같은 장면에 있다는 이유로 다른 리그를 합치지 않는다. 원본 sourceAssemblyRoot와 판정 경로를 기록한다. 무기·효과는 원본 계층에 포함될 수 있으며 뷰어에서 숨길 수 있다. 이 경로는 별도 설정으로만 지정되는 런타임 부품까지 찾아냈다는 의미는 아니다.

FBX의 중간 변환에 원본 메시-골격 관계를 전적으로 맡기지 않는다. source-skin-bindings.json schema 2에 렌더러 world 행렬, 메시 inverse bind, 관절 순서/원본 객체 ID/네임스페이스 경로를 보존한다. 오른손 Y-up 좌표와 column-major 행렬 배열을 사용한다. 원본 메시-local inverse bind에 renderer world의 역행렬을 곱해 뷰어의 world inverse bind로 바꾼다. 로더의 공백 정규화, 이름 없는 외부 래퍼, 동일 FBX ID의 관절 별칭만 정규화한다. 이름이 같다는 이유로 다른 객체를 합치지 않는다.

새 패키지는 source-skin-bindings.json의 선택적 sourcePose에 원본 직렬화 Transform의 local TRS와 경로를 보존하고 initialPose=source-prefab으로 지정한다. 스킨 inverse bind와 프리팹 초기 포즈는 별개다. 효과·교체 부품을 작게 축소하거나 멀리 보관하는 원본 포즈도 유지하며, 포즈가 없는 이전 패키지의 명시적인 source-bind 설정만 기존 기준 포즈 복원 경로로 처리한다. 로딩 시 메시 world 변환, 관절 수/순서, 행렬 유효성을 검사하며 불일치는 오류로 처리한다. 일반 그룹 위의 관절도 부모 변환을 반영해 기준 포즈를 복원한다. 기존 패키지의 초기 포즈를 일괄 변경하지 않는다.

## 진단에서 얻은 교훈

이전 이터널 리턴 조사에서는 구버전 파서가 읽은 null/빈 목록을 원본이 실제로 비어 있다는 증거로 취급했다. 같은 원본 바이트를 Unity 6000.3.20f1 release 레이아웃으로 읽으니 메시·재질·골격 참조가 존재했다. null 참조를 발견하면 우선 버전·필드 위치·바이트 소비 길이·타입 트리 유무를 대조해야 한다. 원본 읽기 오류를 게임의 런타임 조립 규칙으로 단정하지 않는다.

기존 실패 결과는 reports/harness/assembly-evidence-eternal-return.json, 정정된 원본 24개 렌더러 참조는 reports/eternal-return-sua-layout/verified-renderer-references.json에 남긴다. 새로운 source 계층 조립 검사 결과는 reports/harness/assembly-evidence-eternal-restored.json이다. 원본 선택 항목과 실제 재질 이름이 다를 수 있으므로 이름으로 재질을 덮어쓰지 않는다.

## 출처와 재현

- 원본 파서: AssetStudioMod v0.19.0, 고정 출처는 tools/extractors.lock.json.
- release 타입 스키마: UnityPy 1.25.4에 포함된 AssetRipper 계열 TPK. https://github.com/K0lb3/UnityPy 및 https://github.com/AssetRipper/TypeTreeDumps
- tools/generate-unity-renderer-layouts.py로 생성한다. 설치된 UnityPy 버전을 확인하고 TPK SHA-256, 클래스 ID와 버전 경계를 생성 파일에 기록한다. 앱 실행 중 인터넷 다운로드나 Python 호출을 요구하지 않는다.
- UnityPy MIT 고지는 docs/third-party/UnityPy-LICENSE.txt에 보존한다.
- npm run test:unity-layouts는 게임 파일 없이 54개 네이티브 검사를 실행한다. 버전 차이, 잘린 구조, 끊긴 참조, 미래 버전 거부, 헤어 전용 관절, 무관한 리그 거부를 검사한다.
- src/core/source-skin-bindings.js 및 source-bind-pose.js의 수학/경로/실패 원자성 검사는 tests/source-skin-bindings.test.mjs에 있다.

## 남은 경계

이 구현은 지원되는 원본 계층과 기본 재질 연결의 복원이다. 원본 게임 전용 셰이더/후처리, 실행 중에만 추가되는 부품, 새로운 커스텀 직렬화, 모든 게임의 외형 테이블을 복원했다고 보고하지 않는다. 이터널 리턴의 모션은 이번 검증에서 추출하지 않았으며 별도 Unity 검증 게임에서 16개 모션 회귀를 확인한다. 부분 조립·필수 증거 부족은 계속 실패다.

## 교체 구성과 화면 맞춤

`docs/unity-quality-and-runtime-parts.md`의 원본 구성 그래프를 먼저 확인한다. 숨겨진 렌더러를 전부 활성화하지 않는다. 선택 원본의 포즈는 모든 경로·값을 검증한 후 한 번에 적용한다. `tests/source-prefab-pose.test.mjs`는 누락·중복 경로와 잘못된 회전에서 부분 변경이 발생하지 않는지 검사한다.

카메라는 표시 중인 실제 스킨 경계를 사용한다. 여러 메시의 중심·크기에서 멀리 격리된 소품이 있고 가까운 다수가 명확할 때만 캐릭터 중심으로 화면을 맞춘다. 균형 잡힌 여러 대상은 전체 경계를 유지한다. 이 판정은 표시·삭제·골격 변환에 영향을 주지 않으며 전체 부품 화면 맞추기로 보존된 원거리 소품까지 확인한다. 게임의 거리 LOD 전환을 구현하지 않는다.
