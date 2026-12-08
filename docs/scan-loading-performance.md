# 스캔·로딩 속도 개선 — 0.1.63

게임명·캐릭터별 분기를 추가하지 않는다. 검색 범위·분류·원본 조립 검증·품질·모션 개수를 줄여 속도를 얻지 않는다. 스캔 단계와 추출/표시 전체 시간을 구분한다.

## 폴더 감지

파일의 stat·헤더·PAK footer·PE 버전 조사만 최대8개씩 겹쳐 수행한다. 하위 디렉터리의 원래 깊이 우선 순서와 정렬 순서로 결과를 병합해 기존 지문·소스·오류·엔진 근거 순서를 보존한다. 게임 자산의 압축 해제나 변환 워커를8개 띄우는 것이 아니다. 모든 파일 메타데이터를 계속 조사하고 확장자가 다른 외부 리소스의 변경도 지문에 반영한다.

실제 GF2 폴더18275파일·8577소스에서 이전2009/1933ms, 이후813/787ms. 두 구현을 번갈아 실행했고 전체 결과 JSON 해시는 같았다. OS 캐시가 있는 반복 측정이며 전체 패키지 인덱싱/복호화/캐릭터 추출 시간은 아니다.

## Unity 원본 구간 선택

필요한 CAB 의존성 검증 후 Source 경로 → 원본 offset 집합을 만든다. 전체 input 및 segment 순서대로 집합을 조회한다. 기존 Inputs×needed, Segments×needed 중첩 탐색을 제거했다. CAB 충돌·누락·순환·카탈로그 지문 검증과 반환 내용은 유지한다. 상주 카탈로그 캐시나 모든 게임 자산의 동시 메모리 적재는 추가하지 않았다.

고정된 이전 코드를 같은 프로세스에서 번갈아 호출한 합성6000입력/1400선택은 중앙값209→35ms였다. 실제45MB GF2 카탈로그의 작은21입력 선택은206→208ms로 실질 차이가 없었다. 두 결과의 직렬화 해시가 같다. 큰 의존성 집합에 유리한 개선이지 모든 모델 로딩의6배 개선이 아니다. JSON stream/UTF8 파싱 시도는 실제 사례에서 느려져 채택하지 않았다.

## 뷰어의 모션 포함 패키지

캐릭터/일반 모션 추가의 중복 루프를 collectPackageClips로 통합했다. 외부 애니메이션 파일을 파일당 한 번 파싱하고 원본 manifest 순서로 선택 클립을 연결한다. 외부 루트는 매 파일 처리 후 즉시 해제한다. 같은 클립의 서로 다른 별칭은 독립적으로 보존한다. 모션 전용 리그에 본체 정점·재질·외형 상태 sidecar를 재적용하지 않는다. 본체는 기존 조립 계약을 계속 검증한다. 지연 모션 선택 재생 경로는 유지한다.

실제 저장 GF2 본체와 원본13개 모션이 같은 외부 FBX를 공유하는 패키지로 반복 교체·기하·모션·관절 움직임·GPU 자원 수를 검증한다. 이전 릴리스는 본체 정점 sidecar를 외부 모션 리그에 적용해 실패했으므로 같은 입력의 시간 배수는 주장하지 않는다. 신규 전체 추출이나 원본 게임 동일성 인증도 아니다.

## 재현

- node harness/scan-probe-performance.mjs: 실제 설치 폴더 메타데이터 읽기만 수행. 별도 실제 자산 입력 필요.
- .cache/dotnet-sdk/dotnet.exe run --project tests/native-inventory-performance/InventoryPerformance.csproj -c Release -- reports/scan-loading-speed/native-comparison.json: 고정 이전/이후 의존성 선택 비교. 합성과 저장 실제 카탈로그 구분.
- node harness/scan-loading-viewer.mjs: 저장된 실제 본체+모션 조합의 반복 로딩·재생·자원 수 검증.
- tests/package-clips.test.mjs, tests/game-imports.test.cjs, source-format/native tests, model replacement/loading safety 및 네 게임 저장 렌더링 회귀.

결과: reports/scan-loading-speed. 측정되지 않은 전체 스캔·최초 추출·고해상도 이미지 디코딩·GPU 업로드·셰이더 컴파일까지 해결됐다고 보고하지 않는다.
