# Character Studio 검증 가이드

새 실행에는 [실행·검증 규칙](docs/execution-protocol.md)을 적용한다. 아래 명령 목록은 매 변경마다 전부 실행할 목록이 아니다. 결과와 재사용 가능 여부는 [검증 장부](reports/unified-import/ledger.md)에 기록한다.

통합 작업의 단계·검증표 U01~U16은 [통합 이행 계획](docs/unified-import-plan.md)을 따른다. 전체 시나리오는 미완료이며 부분 구현/검사 범위는 [진행 기록](reports/unified-import/README.md)을 따른다. 통합 완료에는 일반 폴더 선택부터 같은 판독 문맥의 모델·모션 연결까지 실제 앱 검증이 필요하며, 기존 저장 패키지/별도 추출 경로 검사를 대신 사용하지 않는다.

`npm run test:import-pipeline`은 판독기/원본 계약과 관련 서비스 회귀다. `node harness/unified-import-core.mjs`는 사용자 설정 저장소를 격리해 실제 CUE4Parse의 작은 색인·캐시를 확인한다. `--unity-source <표본 폴더>`로 실제 Unity 표본도 순차 확인한다. 모델 조립·게임 UI/포터블·ZZZ 블록 지원 검사로 확대하지 않는다. 새 계약 회귀는 `test:components`에도 포함했다.

## 운영 폴더·선택 모션과 기존 저장소

`node harness/installed-folder-index.mjs <설치 폴더> --model-id <원본 ID> --motions`는 운영 레지스트리로 실제 색인→모델→선택 모션을 실행한다. 사용자 등록 저장소만 격리하며 워커를 대체하지 않는다. 모션의 원본 ID·판독기·지문, 형상/텍스처 미재추출, 모든 계획 후보의 처분과 검증 범위를 기록한다. `--motions`를 생략하면 모델 단계까지만 검사한다.

빌드 후 `node harness/folder-model-motions-ui.mjs <설치 폴더> <원본 ID> <목록 검색어> <원본 클립 이름>`은 일반 데스크톱의 폴더 선택·외형 트리·모델·별도 모션 버튼·재생을 검사한다. 폴더 선택 대화상자 응답과 등록 정보 저장 위치만 격리한다. 원본 목록/추출 요청/워커 결과는 주입하지 않는다. 창은 비활성 표시하며 진단 API는 꺼져 있어야 한다. 결과와 캡처는 `reports/unified-import/folder-ui`에 남긴다. 캐시 사용 여부를 기록하며 캐시 재사용을 새 추출 완주로 표시하지 않는다.

`harness/native-optional-motions.mjs <모델 result.json> <모션 result.json> <원본 클립 이름>`은 수정하지 않은 공통 패키지를 진단 뷰어에 열어 표정 곡선과 분할 primitive의 실제 값·모션 전환 해제를 대조한다. 이 검사는 운영 폴더 UI나 공통 조립 수용을 대신하지 않는다.

기존 `npm run test:library`에 `LIBRARY_MODEL`, `LIBRARY_MOTIONS`, 필요하면 `LIBRARY_CLIP`을 지정해 실제 패키지의 저장·모션 추가 갱신·재시작·오프라인 재열기를 검사한다. 원본 조회/폴더/추출 IPC를 차단하며 검사기 소유의 입력 복사본만 삭제한다. 지연 모션은 정확한 선택 항목이 실제 로드된 뒤 재생 상태를 확인한다. 큰 입력을 사용자 원본에서 직접 삭제하거나 라이브러리 저장소 확장 L1을 구현한 것으로 표시하지 않는다. 최신 실제 결과는 [phase13](reports/unified-import/phase13-operational-motions-library.json)을 따른다.

본문 선택 회귀 `test_unity_body_selection.py`와 `test_anime_body_reader.py`는 64비트 물리 정체성·누락/중복·디코딩 전 선택·계층 전용/전체 모델 기본 정책을 검사한다. 10,000개 합성 헤더의 선택 검사는 실제 대규모 게임의 메모리 측정이 아니다. [phase14](reports/unified-import/phase14-selective-clip-bodies.json)는 실제 1개/전체 66개 본문 범위와 이전 데이터 해시 일치, 모델·계층 보존, 뷰어 재생을 별도로 기록한다. 본문을 디코딩하지 않은 것과 컨테이너/해시 바이트를 읽지 않은 것을 구분한다.

## 공통 렌더링 품질

보조 마스크 좌표와 그림자는 `npm run test:surface-sampling`, 빌드 후 `npm run test:surface-gpu`로 검증한다. 전자는 원본 변환·재질 보존과 투명 그림자 정책, 후자는 합성 모델의 실제 GPU 픽셀 변화와 셰이더 동시 적용을 검사한다. 원본 게임 셰이더 재현 인증으로 사용하지 않는다.

`npm run test:texture-quality`는 원본 픽셀·UV·색 공간·재질 값을 보존한 이방성 샘플링을 검사한다. 빌드 후 `npm run test:render-quality`는 저장된 네 게임 패키지의 실제 뷰어 화면, 환경 반사 on/off, 재질 값 보존과 UI를 검사한다. 재추출·원본 게임 화면 동등성 검증과 구분하며 자세한 범위는 `docs/common-render-quality.md`를 따른다.

## 구조 반례 진단과 판정 범위

추출·뷰어 코드를 수정하기 전에 가설의 적용 범위를 확인하려면 다음을 사용한다.

- `npm run test:assembly-policy`: 원본 부분집합 판정기의 정상/실패 회귀. 미해결 교체 선택을 부분집합 일치로 통과시키지 않고, 명시적 included가 원본 active보다 우선함을 검사한다. 범위는 source-assembly-evidence-only이며 전체 외형 발견이나 게임 화면 재현의 인증이 아니다.
- `npm run test:import-contracts`: 실제 JS 함수를 호출하는 순수 메모리 반례와 정상 대조군. 게임 설치·원본 변경·게임 실행·FBX 왕복·스크린샷은 하지 않는다. 마지막에 reports/harness/import-contracts.json만 기록한다. 캐시 반례는 함수 호출 중에만 가상 파일 시스템을 사용하고 보고서를 쓰기 전에 원상 복원한다. 실행은 단일 프로세스에서 순차 진행한다.

진단 종료 코드: 0은 실행한 합성 입력에서 열린 반례를 관측하지 못함, 2는 확인된 반례가 남아 있음, 1은 하네스/근거 위치 오류다. 0도 게임 호환성 전체 통과가 아니다. known-gaps를 expected-pass로 바꾸거나 종료 2를 버리고 전체 성공으로 요약하지 않는다.

각 사례는 satisfied, confirmed-gap, limited-evidence를 구분한다. 별도의 reviewedObligations는 코드에서 관찰한 제약이나 시험 가설이며 status=not-executed다. 소스 앵커/해시 확인은 그 시나리오의 네이티브 실행 검사가 아니다. 같은 관절 정체성 문제의 세 포즈 변형은 한 근본 원인으로 센다. 최신 생산자의 NamespaceFrames 방어가 있으므로 합성 로더 반례를 현재 GF2 패키지의 실제 오류로 확대하지 않는다. 카메라 관찰은 카메라 결함 판정이 아니며 메타데이터 지문 한계도 실제 게임의 캐시 오사용을 재현한 결과가 아니다.

추론 근거와 14개 다음 시험 설계는 docs/import-contract-reasoning.md 및 harness/fixtures/import-contract-matrix.json을 따른다. 실제 게임 수정 검증과 합성/저장 결과 재검사를 따로 보고한다. docs/import-architecture-review.md와 reports/import-architecture-audit-0.1.43.json은 하네스 보정 전의 역사적 진단이며 당시 해시/조건을 최신 코드로 간주하지 않는다.

전체 완료 보고에는 일반 회귀와 구조 진단을 함께 포함한다. 현재 test:components가 통과해도 구조 진단에는 열린 반례가 남을 수 있다.


검사는 실제 기능과 입력 범위를 함께 기록한다. 합성 모델 성공, 컨테이너 목록 읽기, 특정 게임의 모델·모션 성공은 서로 다른 검증이다.

## 실행

먼저 `npm run fixtures`, `npm run build`로 절차 모델과 앱을 준비한다. 추출기 검사는 설치된 CUE4Parse·AssetStudioMod 워커가 필요하다. 실제 Unity 검사는 별도로 확보한 검증 게임을 사용하며 `UNITY_IMPORT_SOURCE`로 경로를 지정할 수 있다.

| 명령 | 내용·결과 |
| --- | --- |
| `npm test` | 재생·관절·포즈·스프링 핵심 로직. `reports/core-tests.json` |
| `npm run test:unity-layouts` | 버전별 렌더러·참조·같은 골격 계층/무관한 리그 거부 54개 네이티브 검사. `unity-layouts.json` |
| `npm run test:components` | 분류·객체 ID·참조·캐시·공유 리그·기준 포즈·glTF 변환. `reports/component-tests.json` |
| `npm run harness` | 실제 Electron에서 절차 모델의 파싱·재생·관절·배속·포즈·렌더링 |
| `npm run test:imports` | 자동 가져오기 작업 체인과 실제 네이티브 암호화 컨테이너. `automatic-import.json`, `automatic-folder.json` |
| `npm run test:keys` | 위 암호화 컨테이너 검사만 단독 실행 |
| `npm run test:unity-imports` | 실제 별도 Unity 게임의 자동 색인·모델·부품 선택 후 한 번의 불러오기·나중 모션 추가·재생. `unity-model-motions.json` |
| `npm run test:model-motions` | 실제 모션 전용 glTF 브리지와 왼쪽 버튼, 현재 모델·포즈 보존, 중복 방지·취소·모델 교체 시 결과 거부 |
| `npm run test:registry-paths` | 실제 C# 경로 해석과 패치/전체 레지스트리 우선순위 병합 |
| `npm run test:registry-copies` | 같은 경로의 레지스트리가 들어 있는 합성 PAK 두 개를 실제 파서로 읽고 분류 유지 확인 |
| `npm run test:packaged` | 배포 EXE의 파일 열기·패키지·클립·렌더링·개발용 훅 비노출 |
| `npm run test:library` | 저장 전용 목록·모델 저장·모션 추가 갱신·중복 파일 방지·앱 재시작 후 오프라인 재열기 |
| `npm run test:layout`, `npm run test:lighting` | 패널 크기·텍스트 배치와 조명 조작 |

UI 결과는 `reports/harness/`에 저장한다. 자동 가져오기와 모션 하네스에 `IMPORT_PACKAGED=1`을 설정하면 package.json의 현재 버전 EXE를 검사한다. 레지스트리 하네스에 `REGISTRY_UI=1`을 추가하면 네이티브 색인에서 실제 분류 화면까지 검사한다.

## 원본 조립 증거 검증

공통 기준은 [ASSEMBLY_GUIDELINES.md](ASSEMBLY_GUIDELINES.md)에 정의한다. `node --test tests/assembly-assessment.test.mjs`는 형상만 출력된 경우, 재질 0개, 원본 참조 누락, 같은 이름의 모호한 후보, 근거 없는 면제, 정상 단색 재질·정적 모델을 검사한다. `npm run test:components`에도 포함한다. 합성 정책 테스트가 실제 조립 성공을 인증하지는 않는다.

저장된 가져오기 작업 폴더를 환경 변수 `ASSEMBLY_JOB`에 지정하고 `npm run test:assembly-evidence`를 실행한다. `ASSEMBLY_REPORT`로 출력 경로를 바꿀 수 있으며 기본 결과는 `reports/harness/assembly-evidence.json`이다. 원본 설치 폴더를 다시 스캔하지 않는다. 현재 저장 보고서 어댑터는 Unity만 지원하며 다른 엔진은 명시적으로 거부한다. 판정 정책 자체는 게임/엔진 이름을 사용하지 않는다.

종료 코드 0은 필수 조립 증거 확인, 2는 감사가 완료됐지만 조립 수용 판정 실패, 그 밖의 오류는 감사 실행 실패다. CI에서 종료 코드 2를 성공으로 바꾸지 않는다. `assessmentCompleted`와 `assemblyVerified`는 다른 항목이다. 메타데이터의 meshes 양수는 형상 출력의 증거일 뿐 실제 기하·스킨·화면 완전성의 증거가 아니다. 기존 보고서에서 정보가 없으면 unknown으로 남긴다.

`reports/harness/assembly-evidence-eternal-return.json`은 저장된 수아 추출 결과를 재검사한 조립 실패 사례다(진단: 부분 조립). 원본 재질·색상 샘플에 대한 별도 읽기 전용 조사는 `reports/eternal-return-sua-audit/`에 보존한다. 원본 데이터 분석과 저장 보고서 재검사의 범위를 섞지 않는다. 다음 연결 복원 구현 후에는 같은 입력이 올바르게 조립되는 양성 사례와 잘못된 조합을 거부하는 음성 사례를 모두 추가한다. 지금의 누락 감지만으로 연결 복원 완료를 선언하지 않는다.

## 자동 가져오기 회귀 조건

- 폴더 선택만으로 감지·목록 조사·필요한 키 탐색과 재시도가 이어진다.
- 목록을 채우는 것만으로 첫 모델을 자동 추출하지 않는다.
- 플레이어블과 몬스터 등 분류를 전환해도 원본·후보가 사라지지 않는다.
- 모델과 부품의 선택만으로 추출하지 않는다. 불러오기 확인 이후의 검사·빠른 추출은 한 작업 흐름만 사용한다. 삭제한 수동 검사/추출 컨트롤이 DOM에 되살아나지 않는지 확인한다.
- 명시적으로 고른 얼굴·머리·헤어를 구분하며 한 번의 불러오기로 함께 연결 검사 후 조립한다. 미확인 프리셋을 기본값으로 인증하지 않는다.
- 잘못 연결한 키는 실제 디렉터리 검증 후에만 대체한다. 설정의 base64 키·키 부재·버전 미확인도 검사한다. 공개 결과에 키 본문을 넣지 않는다.
- 취소·실패·설정 변경 뒤 현재 모델을 보존하고 다음 작업을 시작할 수 있어야 한다.
- 모션은 별도 요청이며 현재 모델·선택 관절·포즈를 다시 설치하지 않는다.

## 결과 해석

합성 PAK와 절차 모델 검사는 특정 게임 지원 인증이 아니다. 별도 Unity 게임의 성공도 ZZZ 전용 어댑터나 모든 Unity 게임 지원으로 확대하지 않는다. 실제 게임 패키지를 제공한 검증은 입력·모델·클립 수·화면·실패 목록을 함께 기록한다. 기존 HIT2·ZZZ 결과와 조사 보고서는 해당 입력의 증거로 보존한다.

뷰어 스프링 성공은 원본 머리카락·의상 물리나 바스트 모핑 재현을 의미하지 않는다. 원본에 없는 이모트를 만들고 원본 모션이라고 표시하지 않는다. 실패한 원본 패키지를 누락한 채 전체 성공으로 보고하지 않는다.

원본 게임은 수정하지 않는다. 테스트 임시 파일은 검증 전용 폴더에 기록하며 해당 폴더만 정리한다. 실제 설치 폴더를 직접 대신 조사하지 말라는 요청이 있으면 저장된 결과와 합성 하네스로 기능만 검증한다. 제3자 도구의 출처·버전·변경과 라이선스를 유지한다.

스킨 조립 회귀 검사는 부품별 기준 포즈·스킨을 보존하면서, 실제 사용하는 관절·상위 관절의 계층 불일치는 거부하는지 확인한다. 기준 포즈 차이만으로 거부하지 않는다. normalized/sparse 가중치와 잘못된 버퍼도 검사한다. `reports/odin-saved-skin-reassembly.json`은 기존에 추출된 메시와 버퍼를 재조립한 증거이며, 원본 설치 폴더를 다시 스캔한 결과나 원래 외형 선택의 인증이 아니다.


## 부품별 스킨·모션 표시 검증

`npm run test:modular-preview`는 `CUE_REPORT`에 지정한 저장된 네이티브 export/result.json을 실제 조립 코드와 GLTFLoader·뷰어로 읽는다. `CUE_MOTION_REPORT`로 별도 원본 모션 결과를 추가하고 `MODULAR_OUTPUT`으로 검증 패키지를 보존할 수 있다. `MODULAR_PACKAGED=1`을 추가하면 보존한 패키지를 현재 배포 EXE에서도 열어 검사한다. 원본 설치 경로를 하네스에 하드코딩하지 않는다. 스킨·기준 포즈 보존, 모션과 수동 포즈 전달, 유한한 스킨 경계 및 렌더러 오류를 검사하고 reports/harness/modular-preview.json·png를 생성한다. 원본 게임의 조합 허용 여부나 모든 모션의 시각 품질을 인증하는 검사는 아니다.


## 원본 텍스처 연결 검증

`node harness/unity-cutout.mjs`는 게임 파일을 사용하지 않는 합성 셰이더·모델로 공통 Unity 컷아웃 경로를 검증한다. 원본 마스크의 red 채널에서 discard 조건을 복원하고, 다른 base alpha/RGB를 잘못 쓰지 않는지 검사한다. 실제 뷰어에서 MASK 상태와 불투명 대조군의 픽셀 차이, 동일 프레임의 안정성, GPU 오류를 확인해 `reports/harness/unity-cutout.json`·png에 기록한다. 실제 게임의 알파 수식이나 런타임 전역 값이 복원됐다는 증거로 사용하지 않는다.

`UNITY_OPACITY_PACKAGE`에 알파 후보를 보존한 추출 패키지를 지정하고 `npm run test:unity-opacity`를 실행하면 실제 UI로 두 후보를 선택해 화면 차이를 비교한다. 기본 상태에서 후보 텍스처가 로딩되지 않는지, 기존 표시 복원이 정확한지, 모델·포즈·모션이 유지되는지와 다른 모델로 바꿀 때 UI가 정리되는지를 검사한다. 결과는 `reports/harness/unity-opacity-preview.json`·png에 저장한다. 원본 런타임 설정을 알아낸 검사와 구분한다.

`UNITY_MATCAP_PACKAGE`에 저장된 반사 근사 입력을 포함한 패키지를 지정하고 `npm run test:unity-matcap`을 실행하면 실제 UI로 기본 꺼짐·지연 로딩·GPU 컴파일·화면 변화·정확한 원상 복원을 확인한다. 알파 후보와의 결합, 캐시된 셰이더 재사용 후 재생 시간, 모델 교체도 검사한다. 감사 목록의 미사용 재질과 현재 모델이 쓰는 재질을 구분해 보고한다. 이는 원본 런타임 반사 배열·후처리·게임 화면 복원의 인증이 아니다.

`SURFACE_PACKAGE`에 피부·헤어 근사가 포함된 준비 패키지를 지정해 `node harness/source-surfaces.mjs`를 실행하면 실제 WebGL 프로그램 컴파일, 피부 프로파일/마스크, 헤어 알파·방향성 반사를 검사한다. 효과를 각각 켜고 끈 실제 픽셀 차이도 확인한다. 픽스처에는 두 효과가 모두 보이는 영역이 있어야 하며, 원본 게임 화면과 동일함을 인증하는 검사는 아니다. 결과는 reports/harness/source-surfaces.json·png에 저장한다.

`ROUGHNESS_JOB`에 이미 완료된 원본 재질 추출 작업 폴더를 지정하고 `node harness/odin-material-roughness.mjs`를 실행하면, 검증된 오딘 셰이더 픽스처의 거칠기·금속성을 별도 수식과 원본 픽셀로 대조한다. 프로덕션 변환기에 게임별 수식을 넣는 기능이 아니며 셰이더 해시가 달라지면 실패한다. 결과는 reports/harness/odin-material-roughness.json에 기록한다. 임의 게임의 성공 판정으로 재사용하지 않는다.

컴파일 재질의 합성 검사 `tests/compiled-material.test.mjs`는 임의 파라미터·레지스터, 미지원 쓰기·분기 무효화, 입력 UV, 셰이더 변형 불일치·중복·누락과 계산 크기 제한을 확인한다. `npm run test:components`에 포함된다. 실제 게임 검사에서는 일반 가져오기가 생성한 패키지의 compiled-shader-output 근거·서로 다른 셰이더 해시와 파생 픽셀을 확인한다. 합성 셰이더 명령 검사를 실제 게임 통과로 대체하지 않는다.

`TEXTURE_PACKAGE`에 일반 추출 경로가 만든 charpack을 지정하고 `npm run test:textures`를 실행한다. 실제 GLTFLoader와 뷰어 재질에서 텍스처 참조, 원본 크기, 색 공간, 노멀맵 방향, 부모 재질 상속 및 모션 유지를 검사한다. `TEXTURES_PACKAGED=1`은 현재 버전 실행 파일에서도 같은 패키지를 열어 확인한다. reports/harness/material-textures.json·png를 저장한다. material-settings-audit.json이 있으면 실제 재질의 수치·상태와 원본 채널에서 변환한 픽셀도 대조한다. 원본 셰이더 전체·미해석 수식·게임 화면 일치를 인증하지 않는다.

조립 수용 판정은 `status: verified | failed`다. `diagnosticState: partial | unverified | failed`는 모두 실패에 해당한다. 일부 형상 표시나 조사 완료를 목표 달성으로 보고하지 않는다. 필수 영역을 미검증으로 남긴 채 성공 처리하지 않는다.

## 원본 계층 복원 양성·음성 검사

`ASSEMBLY_VIEWER_REPORT`에 `harness/unity-materials.mjs`가 만든 뷰어 보고서를 추가하면 해당 패키지의 SHA-256을 저장된 작업과 대조한다. 해시가 다르면 거부한다. 뷰어 보고서에는 실제 모델 표시 픽셀 차이, 원본 렌더러 전체 대조, 원본 재질/텍스처 ID, 유한한 스킨 경계, 원본 renderer world로 계산한 bind-pose 경계 검사가 포함된다. 모든 필수 증거를 확인한 선택 원본 계층에만 verified를 허용한다. 게임 실행 중 부품과 셰이더 전체 재현은 별도 범위다. 메타데이터만 있거나 필수 확인이 빠지면 실패를 유지한다.

`UNITY_MATERIAL_PACKAGE`로 새 일반 Unity 추출 패키지를 지정하고 `npm run test:unity-materials`를 실행한다. `UNITY_MATERIAL_PACKAGED=1`은 현재 EXE로도 열어 확인한다. 이터널 리턴의 초기 실패는 음성 사례로 보존하고, 원본 참조·스킨을 복원한 새 사례는 `reports/harness/eternal-final-materials.json` 및 `assembly-evidence-eternal-restored.json`에 기록한다. 이전의 원본 참조가 없다는 진단은 잘못된 레이아웃 판독으로 정정됐으며 `docs/unity-source-assembly.md`에 근거를 남긴다.
# 원본 형식 처리·대규모 목록 검사

캐릭터 외형 목록의 구조·원본 보존 검사는 `tests/appearance-inventory.test.cjs`를 사용한다. 실제 폴더 UI 검사는 `harness/source-format-import.mjs`에서 캐릭터·외형 화면 기본 표시, 미확인 후보 접근, 원본별 선택 및 실제 모델 표시까지 확인한다. 캐릭터 묶음 개수는 공식 캐릭터 수가 아니다.

`npm run test:source-formats`는 합성 입력으로 바이트 기반 선택, 잘못된 후보 거부, 복원 스트림의 임의 읽기, 원본 불변성, 고정 파서 연결, 구간별 의존성 닫힘을 검사한다. `tests/paged-inventory.test.cjs`는 디스크 목록의 모든 페이지·마지막 항목·분류·검색·취소·원본 출처 보존을 검사한다. 실제 게임 모델 조립 성공을 대신하는 검사는 아니다.

`harness/source-format-import.mjs`는 `SOURCE_FORMAT_GAME`과 `SOURCE_FORMAT_MODEL`을 지정한 설치 폴더 검증용이다. `SOURCE_FORMAT_PACKAGED=1`이면 배포 실행 파일을 사용한다. 실제 폴더 자동 조사, 디스크 목록 검색, 원본 연결표 복원, 모델 표시와 추출 출처 유지를 검사한다. 설치 경로와 게임 자산은 하네스에 내장하지 않는다. `harness/unity-materials.mjs`는 별도로 원본 메시·스킨·재질·텍스처·카탈로그 키·실제 픽셀을 검사한다. 모션 재생 검증은 별도 범위다.

구조와 처리기 추가 기준은 `docs/source-format-registry.md`를 따른다. 실제 게임 검증은 원본 참조·재질·텍스처·골격과 실제 뷰어 화면을 함께 확인하고, 부분 조립은 실패로 판정한다.


3단계 캐릭터 트리는 `tests/character-tree.test.mjs`와 `tests/character-discovery.test.cjs`로 분류·코드·425개 외형 보존을 검사한다. `REGISTRY_UI=1 IMPORT_PACKAGED=1 node harness/registry-copies.mjs`는 합성 PAK을 실제 파서로 읽고 배포 앱에서 225개 외형의 페이지 없는 선택, 부모 변경 시 초기화, 전체 검색의 부품 보존을 확인한다. `reports/character-tree-hit2.json`은 저장된 HIT2 색인 기준이며 신규 원본 재스캔이나 모든 외형 조립의 인증은 아니다.

외형 구성 회귀: `node harness/source-appearance-configs.mjs`. 로컬 HIT2 분석 요청 파일의 기존 읽기 설정을 사용해 실제 폴더를 스캔하고, 원본 A/B 행이 같은 본체를 사용하면서 별도 선택되는지와 미확정 필수 부품의 차단과 수동 연결값 주입 거부를 검사한다. 0.1.38의 수동 연결을 사용한 A/B 렌더 결과는 재질 차이 검증 증거이며 원본 연결 복원 성공의 증거로 사용하지 않는다. 임의 새 게임 전체의 호환성 검증은 아니다. `reports/source-appearances/ab-export.json`의 네이티브 결과로 본체 동일·몸체/헤어 재질 상이 여부를 대조한다.

0.1.40 네이티브 기본값: py -3 -m unittest discover -s tests -p test_native_component_defaults.py -v. 합성 PE의 임의 부품명/관절명 회수와 모호한 후보·틀린 부모 거부를 검사한다. 실제 앱은 node harness/source-native-connections.mjs로 폴더 스캔, 수동 지정 없는 A/B·KK Staff Grade6 자동 조립과 원본 모션 재생을 검사한다. source-appearance-configs.mjs는 현재 native 하네스로 연결되는 진입점이다. 0.1.39의 차단 결과는 이전 회귀 기록으로 보존한다.

## Unity 원본 기본 구성과 초기 포즈 회귀

- `npm run test:resource-schemes`: 게임 파일 없이 합성 원본 표의 직접 외래 키·기본값·반복 packed 참조·누락·지역 사본 충돌·잘린 바이트를 검증한다. 결과는 reports/harness/resource-schemes.json이다.
- `npm run test:components`: source-prefab-pose의 포즈 원자성, 모델 중심 카메라 경계, 저장소의 실패 패키지 거부를 포함한다.
- `npm run test:unity-layouts`: 네이티브 렌더러와 품질 판정 54개 검사.
- `npm run test:gf2-assembly`: 로컬 원본 설치와 reports/gf2-review의 두 current-job.txt가 가리키는 실제 재추출 패키지가 필요하다. 기본 의상 표의 바이트를 별도 reader로 읽고 해시·외래 키·슬롯 기본값을 대조한다. Ksenia 6개/Helen 31개 원본 렌더러, 실제 텍스처·스킨·원본 TRS, GPU 컴파일, 표시/숨김 화면 차이와 전체 부품 화면 맞춤을 검사한다. 결과는 reports/gf2-review/final-assembly.json 및 각 final.png다. 진단용 수동 메시 숨김이나 양면 재질 강제를 사용하지 않는다.
- `node harness/gf2-partial-assembly.mjs`: 배포 앱에서 알려진 미해결 원본 구성 패키지의 실패 표시·라이브러리 저장 차단을 검사한다. 해당 unresolved-job 포인터와 배포 파일이 필요하다.
- `npm run test:unity-imports`: 별도의 공개 Unity 샘플에서 자동 감지→모델→모션 16개 추가→재생 회귀를 검증한다.

원본 기본값 복원과 실행 중 사용자 의상을 구분한다. 실제 표시 픽셀 검사는 빈 화면이 오류 없이 렌더링된 경우를 거부하기 위한 것이며 원본 게임의 셰이더·최종 장면과 동일함을 인증하지 않는다.

`node harness/gf2-packaged.mjs`는 실제 배포 실행 파일에서 두 검증 패키지를 직접 열고 원본 관절·기본 의상 안내와 production 창의 검증 API 비공개 상태를 확인한다. 결과는 reports/gf2-review/packaged-gf2.json이다.

## 0.1.44 관절 정체성 복원

`docs/identity-restoration.md`를 따른다. 원본 전체 관절 경로가 유일하면 잘못된 동명 관절 연결을 복원하고 정점의 실제 추종을 검사한다. 경로 중복·누락과 근거 없는 관절/가중치 순서 변경은 거부한다. 기존 반례의 기대값은 거부 또는 정확한 복원이며, 단위 검사는 실제 복원과 이동을 요구한다. Unity 구성 컴포넌트 탐색은 하위 객체까지 확장하고 선택 충돌은 미해결로 기록한다. 반복 메시 인스턴스·다단 Unreal 연결은 별도 미완료다. 캐시 정책은 이번 수정 범위가 아니다.

## 컴포넌트 인스턴스와 다단 연결

`docs/component-instance-assembly.md`를 따른다. 자산 경로와 instanceId를 구분하고, parentInstance와 순서 있는 원본 TRS/소켓 체인을 유지한다. 반복 자산의 OverrideMaterials는 인스턴스별로 적용한다. `npm run test:component-instances`와 `npm run test:native-instances`는 합성 입력의 의미/실행 검증이며 실제 게임 전체의 지원 판정이 아니다. 원본 허용 조합·미해석 동작은 별개다. 이전 절의 반복 메시·다단 연결 미완료 표시는 0.1.44 시점의 기록이며, 0.1.45의 지원 범위와 한계는 새 문서를 따른다.

## FBX/glTF 재질 UV 회귀

`tests/fbx-material-textures.test.mjs`는 공통 구성요소 검사에 포함된다. `node harness/gf2-appearance-regression.mjs`는 reports/gf2-review/helen-ssr01-current-job.txt가 가리키는 실제 재추출 패키지로 앞·뒤 표시와 배포 실행 파일을 검사한다. 원본 입력과 이전 실패는 .cache/imports/jobs/13d73f67-0a3b-4d20-91f0-8d91904da85c에서 조사했으며 설치 경로를 공개 하네스의 필수값으로 고정하지 않는다. 이미지 실제 검토와 문서의 형식 좌표 근거가 필요하며, 텍스처 연결 개수나 픽셀 변경만으로 UV 정합성을 인증하지 않는다. 상세 계약: docs/fbx-material-uv.md.

## 원본 구성을 보존하는 코드 트리

`node --test tests/character-tree.test.mjs`는 코드 묶음이 원본 ID를 합치거나 잃지 않는지, 같은 컨테이너의 동명 객체도 구별하는지 검사한다. `node harness/configuration-tree.mjs`는 합성 원본을 실제 UI에 전달해 코드/원본 선택, 전체 구성, 부모 변경 초기화, 원본 하나만 전달하는 불러오기 요청을 검사한다. `CONFIGURATION_ENTRIES`에 저장 원본 항목 배열 JSON 경로를 지정하면 같은 검사를 저장한 실제 목록에 적용한다. `IMPORT_PACKAGED=1`은 현재 버전 배포 실행 파일을 사용한다. IPC는 검증용으로 대체하고 추출 요청은 의도적으로 취소하므로 실제 모델 추출·렌더링 성공을 주장하지 않는다.

## 원본 구성 집합의 실제 추출·뷰어 검사

`harness/validate-configuration-set.mjs`는 CONFIGURATION_ENTRIES의 원본 항목 배열, CONFIGURATION_REQUEST_TEMPLATE의 기존 유효 추출 요청, 선택적인 CONFIGURATION_VALIDATION_OUTPUT을 받는다. 실제 원본을 읽고 원본 ID마다 개별 추출·뷰어 메시/재질 진단·두 방향/전체 부품 화면을 저장한다. 제품 목록 검증처럼 IPC를 대체하지 않는다. 각 추출 실패를 기록하고 나머지 항목을 계속 확인한다. 이름이 같아도 합치지 않는다. structuralChecksPassed는 제한된 구조 검사값이며 독립적인 시각 검토나 전체 게임 화면 재현 인증을 대신하지 않는다. 모션은 요청하지 않는다. 원본 null 참조, 비어 있지 않은 미해결 참조, 서브메시보다 많은 원본 재질 슬롯, 경로 표에 없는 런타임 보조 렌더러를 서로 다른 문제로 기록한다.

## Unity 빈 값과 추가 재질 패스 회귀

`node --test tests/source-material-passes.test.mjs`와 `node tools/run-unity-layout-tests.mjs`로 null/실제 누락/추가 패스/모프와 골격 보존/공유 인스턴스 분리를 검사한다. 실제 구성 집합의 재추출은 validate-configuration-set 하네스를 사용한다. 정상 목록 선택만 통과한 결과와 실제 원본 추출·화면 검사를 분리해 기록한다.

## 원본 상위 연출 문맥 감사

Unity 작업자의 audit 연산은 선택 계층 외에 상위 객체, PlayableDirector→Timeline 자산/클립 참조, 원본 장면 컴포넌트를 별도 JSON으로 기록한다. 감사에서는 일반 Object로 읽힌 네이티브 컴포넌트도 원본 타입 트리로 읽고 실제 미해결 포인터를 남긴다. 전체 클래스 로드는 audit에만 적용한다. 곡선의 Infinity/NaN 값은 감사 자료에서 이름 있는 값으로 보존하며 일반 기하 허용 조건을 완화하지 않는다. traversalComplete는 방문 대상으로 정한 종류의 큐 소진이며 게임 코드/전체 런타임 완전성 인증이 아니다.
# 모델 로딩 안전성 0.1.51

검증 범위와 실행 명령은 [model-loading-safety.md](docs/model-loading-safety.md)를 따른다. 위험 크기 선언은 작은 합성 입력으로 검증하고 시스템 고갈은 재현하지 않는다. 로딩 거부 시 이전 모델·포즈 보존, 반복 닫기 후 GPU 자원 수, 미사용 원본 데이터의 지연 압축 해제를 검사한다. 실제 네 게임 저장 패키지 회귀와 전체 게임 지원 인증을 구분한다.

# Unity packed material 입력 0.1.52

`npm run test:packed-inputs` 및 `docs/unity-packed-material-inputs.md`를 따른다. ordinary worker 수집→공유 디코더→변환→GPU를 함께 검증한다. pass/keyword 소유권·unknown poisoning·물리 경계·좌표·sampler·alpha를 독립 반례로 확인한다. 변환 수치만으로 인게임 동등성을 선언하지 않는다. 실제 결과는 `reports/gf2-material-fix/`에 기록한다.

## 공통 합성 0.1.53

[common-material-compositing.md](docs/common-material-compositing.md)의 독립 GPU 수식, 헤더 fixture, 실제 새 추출, 저장 패키지 회귀를 함께 실행한다. 테스트용 Electron은 builtin `require('electron')`을 사용하며 npm wrapper의 절대 경로를 require하지 않는다. baseline 정적 RGB와 광원 의존 RGB를 별도 판정하고 원본 HDR 환경 동등성을 선언하지 않는다. 결과는 `reports/common-blend/`에 남긴다.

## 공통 HDR·후처리 0.1.54

[common-postprocessing.md](docs/common-postprocessing.md)의 설정·MSAA·예산 단위검사와 `node harness/post-gpu.mjs`, 빌드 후 `node harness/post-viewer.mjs`를 실행한다. HDR 값>1 보존·합성 후 단일 화면 변환을 독립 수치와 대조한다. 원본 재질 불변, UI 조절·초기화·버퍼 해제·예산 복구를 검사하며 네 게임 뷰어와 모델 자원 보호 회귀를 함께 확인한다. 결과는 `reports/common-postprocessing/`이며 원본 설정 자동 수집은 별도 단계다.


## 원본 동적 재질·후처리 자료 0.1.55

`npm run test:components`에 runtime-surface/source-vertex-attributes/model-postprocessing 반례가 포함된다. `node harness/runtime-surface-gpu.mjs`는 독립 GPU RGB/금속 F0/UV1/색 공간/복구를 검사한다. `RUNTIME_MODEL`과 `RUNTIME_REPORT`를 지정한 `node harness/runtime-appearance.mjs`는 새 원본 추출의 기하·골격 유지, 실제 동적 기여, 셰이더 컴파일·닫기 자원 해제를 검사한다. `tests/native-appearance-contracts/Appearance.csproj`는 정확한 PPtr와 UV 전송 계약을 검증한다. 후처리 원본은 metadata 전용 연산으로 실제 조사하되 UI IPC fixture와 구분한다. 상세 제한은 `docs/source-runtime-appearance.md`.

## 작업 캐시 관리 0.1.56

`tests/import-cache.test.cjs`는 등록 설정/키 이동/라이브러리/원본 이력 보존과 링크·작업 중 거부를 임시 폴더에서 검증한다. `node harness/import-cache.mjs`는 배포 UI/preload와 임시 작업 공간의 실제 정리 서비스를 연결한다. 자세한 범위는 `docs/import-cache.md`를 따른다.

## 모션 메모리 분할·재예약 0.1.57

`node --test tests/memory-work-queue.test.mjs tests/deferred-motions.test.mjs`, 빌드 후 `node harness/deferred-motions.mjs`, `tests/native-memory-scheduling/MemoryScheduling.csproj`를 실행한다. 실제 시스템 고갈을 재현하지 않는다. 원본 작은 묶음의0클립 결과를 모션 복원 성공으로 계산하지 않는다. `docs/memory-scheduling.md` 참조.

## 모델 교체 작업 예산 0.1.58

`npm run test:model-replacement`는 저장된 실제 GF2 두 모델을 직접 교체한다. `tests/model-loading-safety.test.mjs`는 이전 모델 추정치의 중복 가산 금지, 6GiB 상한, 실패 후 정리와 공유 이미지 보존을 검증한다. `docs/model-loading-safety.md` 참조.

## 원본 상태별 구성 0.1.59

`npm run test:render-contexts`는 원자적 상태 선택·동시 착용 부품 유지·원본 품질 제외와 실제 Colphne 상태 전환을 검사한다. 실제 자산 검증 입력은 reports/colphne-leg의 원본 조사 결과이며 공개 합성 테스트와 구분한다. 새로운 이름/경로·참조 누락·상태 충돌은 tests/source-render-contexts.test.mjs에 포함한다. docs/source-render-contexts.md 참조.

## 실제 모션 실패 회귀 0.1.60

`node --test tests/stream-motion-payload.test.mjs tests/unresolved-transparent-preview.test.mjs`, `tests/native-motion-paths/MotionPaths.csproj`, `npm run test:motion-incident`를 사용한다. 실제 저장 입력을 사용한 GF2 두 모델·HIT2 재생과 합성 입력의 경계를 구분한다. 결과·범위는 docs/motion-source-recovery.md 및 reports/motion-incident를 따른다.

### 0.1.61 외형 스타일
화면 상태명은 스타일 1·2로 표시하고 원본 ID/용어는 보존한다. 동일 원본 의존성과 완전한 루트 메시 테이블 대응으로 관련 상태를 찾는다. 이름만으로 상태 생성·모델 통합 금지. 별도 하위 부품 테이블을 몸체 정체성과 혼동하지 않는다. 검증: `tests/source-render-contexts.test.mjs`, `harness/style-context-discovery.mjs`, `harness/source-render-contexts.mjs`, `harness/packaged-render-contexts.mjs`. 세부 근거·한계: `docs/source-render-contexts.md`, `reports/style-contexts/`.

### 0.1.62 외형 발견과 의미 검증
원본 필드명과 무관한 참조 목록 발견 → 품질·외형·미해석 의미 분류 → 중립 상태 계약 검증 → 뷰어 적용 순서다. 목록만으로 배타 상태를 만들지 않는다. Dorm/Fight는 등록된 입력 해석기 하나이며 공통 경로를 우회하지 않는다. Unity 표준의 일정한 활성화 곡선 입력도 지원하되 시간 변화/미지원 채널/전체 활성화/품질 전환은 스타일로 오인하지 않는다. 검증 그룹과 조사 coverage를 분리한다. 세부 지원 범위 및 합성/실제 검증 구분: docs/source-render-contexts.md. `npm run test:appearance-discovery` 및 reports/appearance-discovery 참조.

### 0.1.63 스캔·로딩 성능
폴더 파일 I/O만 최대8개로 겹치고 기존 깊이 우선 순서로 지문·목록을 병합한다. 원본 구간은 정확한 경로/offset 집합으로 선택한다. 외부 모션 파일은 한 번만 파싱하고 본체 외형 sidecar를 모션 리그에 재적용하지 않는다. 조립 검사·최고 품질·메모리 보호·지연 모션은 유지한다. 단계별 성능 수치와 실제/합성 검증 구분은 docs/scan-loading-performance.md 및 reports/scan-loading-speed 참조.

### 메모리 보호 성능 조사 (2026-11-03)
제품 설정 변경 없이 고정된 소규모 실제 모션에 GC 강도와 CAB 분할 비용을 비교한다. 2GiB 커널 상한 유지, 낮은 여유에서는 중단하며 위험한 전체 게임/OOM 재현을 하지 않는다. docs/memory-protection-audit.md와 reports/memory-protection-audit/results.json 참조.

### 0.1.64 워커6GiB·적응형 묶음
뷰어와 Unity/Unreal 추출 워커의 최대 상한을6GiB로 맞춘다. 실제 여유 RAM에 따라 줄이고 재시도도6GiB를 넘기지 않는다. CAB 고정16 재시작 대신32에서 시작해 실제 peak commit에 따라 확대/축소한다. 큰 단일 구간은 압축 크기로 거부하지 않으며 동일 구간을 공유하는 CAB의 중복 비용을 세지 않는다. FBX당16클립과 지연 재생은 유지한다. 압력은 실패한 원본부터 재예약하고 원본을 누락시키지 않는다. 현재 정책 및 제한·실제/합성 검증 범위는 docs/memory-scheduling.md 및 reports/adaptive-memory 참조. 이전4GiB 또는 모든 CAB 고정16 지침은 현재 정책이 아니다.

### 0.1.65 공유 캐시 정션
캐시 정리에서 추출기의 재생성 슬롯 간 연결만 실제 경로를 검증한 뒤 처리한다. 정션과 실제 루트는 유지하고 내용만 정리한다. 외부/슬롯 밖/중첩 임의 링크는 계속 차단한다. 등록 원본·저장 라이브러리·키/매핑의 실제 경로 보호도 유지한다. 운영 캐시로 삭제 테스트하지 않는다. docs/import-cache.md 및 tests/import-cache.test.cjs, harness/import-cache.mjs 참조.


## 0.1.66: Independent motion ownership and articulation

Matching a path in the selected transform hierarchy does not prove an animation belongs to that character. Generic `root` paths occur in props, scene placement clips and independent character rigs. Do not infer ownership from a common dependency container, clip name, character name or a track-count threshold.

For optional Unity compatible-path discovery, preserve the original SkinnedMeshRenderer bone references before detaching renderer links for geometry-free conversion. Admit an independent clip only when all target paths remain unambiguous and at least one Transform channel targets a skin joint that is not a common ancestor of every referenced skin joint. A single articulated joint is sufficient; root/whole-rig placement alone is insufficient. Preserve controller/Animation source-reference clips separately, including legitimate root-only motions. This is compatibility evidence, not proof of character exclusivity, motion completeness, varying key samples or full humanoid retargeting. Independent rigid-object, morph-only or unresolved-skin clips require another ownership/representation adapter rather than fabricated skeletal compatibility.

Use MotionDiagnostics to write motion-binding-audit.json (source identities, original targets, direct-reference and articulation decisions). Do not blacklist prop or `_Target` names: a real actor action can involve those objects. A complete timeline may need the actor, its props and their independent tracks; do not apply prop tracks to an actor root as a substitute for timeline assembly.

Actual regression: the previous SR0101 result contained 314 clips from 117 CABs. Re-reading those CABs exposed 496 total clips; the new predicate retained 59 previously accepted clips and excluded 255 without articulation evidence. All 59 retained names were Colphne in this sample; names are not used by the predicate. The reported CannedHerring_Bedroom_0201 and c_LeneDorm_Bedroom_03_Idle_Target each targeted the same root/Root_M transform, not body articulation. This is a candidate-set regression, not a whole-game timing or completeness benchmark. Filtering before FBX conversion reduces wasted conversion/output, but reading candidate containers and their dependencies is still necessary and may dominate search time.

Run native motion-path tests (14 checks) and harness/motion-articulation.mjs against real-source outputs in reports/motion-compatibility. Preserve the existing Dorm 13-clip regression and HIT2 playback checks. Retest animation discovery with the new native backend version; a previously saved motion package still contains its previous list.

Verification outcome: the actual Three.js mixer sampled all 59 retained clips with every target present and 118–181 local transforms changing between samples; the four reported placement/prop clips each targeted exactly one transform. The final worker also retained all 13 existing Dorm clips. Full textured-body visual verification was blocked by the live loading budget when system free memory was approximately 1.2 GiB; protection was not bypassed. Use harness/motion-articulation-rig.mjs for the low-memory source-rig check and harness/motion-articulation.mjs for optional body/GPU verification when memory is available. Do not report the latter as passed based on the former.


## 0.1.67: Remove repeated motion preparation work

Source inspection found three avoidable costs in Unity's batched motion path. The worker resolved/deserialized the same complete source catalog three times, discarding the first closure. It now uses one request-local catalog snapshot for the rig closure and exact clip CABs. It still validates the same root, fingerprint, selected source, ambiguous CABs and dependencies. Do not cache this snapshot across unrelated jobs without invalidation.

The parent now sends only successfully exported source identities to subsequent sequential batches. The worker removes these identities before ModelConverter/FBX export, rather than relying exclusively on final-list deduplication. Source identity, not display name, controls this operation. Failed or retried workers do not advance the exported set. The final dedup remains defensive. Empty batches now write result metadata with motionFiles=[] and model=null without converting or exporting an empty rig. The aggregator selects the first nonempty batch as the transport model and still fails SOURCE_MOTIONS_NOT_FOUND if the complete search yields no motions. Preserve all candidate units, original identities, 6GiB limits and 16-clips-per-output-file bounds.

These changes remove known work by code inspection; no new full-game scan, playback campaign or measured whole-game speedup was requested or performed. Syntax/build checks are not a runtime performance measurement.

Remaining structural costs: each fresh Unity worker reloads the rig/dependencies; unresolved source plans still parse all motion candidates for each model; no persistent per-clip binding/representation index exists yet. The next architecture should cache source motion descriptors (validated source identity, path hashes/paths, channel/property kinds, rig/ownership evidence and source revision) separately from any character-specific compatibility decision. Do not cache an unsupported game/character-name inference as ownership. Bound worker residency and recycle on measured pressure instead of keeping the entire game resident. Unreal currently converts every matched sequence to dense per-bone/per-frame arrays and JSON before later transport; avoiding that intermediary and deferring selected-clip conversion are separate future changes. Neither is implemented by this patch.


## 0.1.68: Actual portable launcher paths

Electron-builder's NSIS portable launcher extracts a child exe into TEMP and exports PORTABLE_EXECUTABLE_DIR and PORTABLE_EXECUTABLE_FILE. app.getPath('exe') is the extracted child location, not the original launcher directory. Use validated absolute launcher metadata for portable workspace discovery and persistent CharacterStudio-data; retain the ordinary exe directory when portable metadata is absent. Discover workspaces by checking the required tool files in explicit/saved candidates and ancestors of launcher, executable, app and cwd locations. Do not hardcode a machine or game path, recursively search drives, or treat an asar bundle containing only the viewer as an extraction workspace. Game registration and credentials remain in the existing workspace registry.

Regression coverage: tests/workspace.test.cjs (three cases), now included in the component runner; harness/portable-workspace.mjs launches the actual portable wrapper with cwd and TEMP outside the project and without harness-injected portable/workspace environment variables. Version 0.1.68 read all five existing registered games through production IPC, kept the registry hash unchanged, and stored persistent data beside the real portable launcher. This did not scan game assets. Existing packaged-smoke coverage launches win-unpacked and alone is insufficient to verify portable bootstrap paths.


## 0.1.70: Source motion facts and streamed Unreal output

Unity now saves model-independent AnimationClip facts while a motion worker already has each CAB loaded. Facts contain original source identity/name, exact binding path hashes/type/property attributes and legacy transform curve paths. No game/character-name matching is introduced. Records are accepted only when parsed clip count equals the original object table count, identities are unique and the physical source is unchanged since before loading. Cache keys include source path, size, last-write ticks, serialized-file offset, CAB, source-format contract and upstream parser module revision. Corrupt/incomplete/missing/stale records return unknown and go through the original loader; ambiguous CAB references also remain candidates. A 16MiB per-record conservative budget limits only optional cache construction/storage; it never limits extraction/search or drops large sources. Cache writes are atomic and source-stamp checked. Basic model indexing still avoids AnimationClip decoding and is not slowed by a mandatory animation pass.

The new motion-index-plan uses the same current-model path identity, avatar aliases and skin articulation index as native conversion. It applies cached source facts to that model anew; direct controller/Animation references remain eligible. Unrelated proven facts can skip their CABs; unknowns remain. Even if the external candidate set becomes empty, the native worker still loads original rig/controller references once. Full/precision search bypasses cached exclusion and reloads candidates. Job results include sourceBindingPlan and progress reports cached/unknown/skipped sources. A cold cache still needs its first normal motion search; do not promise faster initial discovery or whole-game completeness.

The existing Unity source-relation planning step previously entered a full mesh/texture alias reload. It now loads dependencies using metadata types only; appearance export remains on its original complete resolution path. Per-worker rig/dependency reload and conversion of all accepted clips remain; this patch does NOT implement selected-clip native conversion or persistent native workers.

Unreal output now streams original per-bone/frame JSON through MotionSequenceWriter. Tracks are generated one bone at a time, avoiding retention of all bone sample arrays and one huge serialized JSON string. Source decoding, sample count, every translation/quaternion/scale, units, axis conversion and output schema are unchanged. Temporary files become final outputs only after complete success. This reduces intermediary allocation/copying; upstream ConvertAnims and package traversal still cost time, and dense JSON still exists. Do not describe this as sparse original-curve transport or selected-clip decoding.

The regenerable motion-bindings folder is included in cache info/clear; registered paths, keys and saved library protections remain. Checks used small inputs, not a new full-game scan or prolonged playback campaign: native motion facts (18), canonical/articulation paths (14), stream writer exact legacy bytes plus atomic failure, parent plan/empty-batch integration and temporary-cache cleanup. No actual elapsed-time ratio or whole-game peak-memory result was measured for this change. Retain the 6GiB safeguards and prior portable bootstrap fix.

Deployment: use unity-v9-motion-facts and cue4parse-v14-motion-stream. A live previous Unity worker prevented replacing its DLL; the new worker was placed in a separate runtime without interrupting that job. The new Unity runtime reuses existing source-inventory/source-asset-paths/motion-relations through validated same-slot junctions. Cache cleanup derives the current runtime from backend configuration and retains legacy cache coverage. Optional motion-fact writes are skipped when worker headroom is below 128MiB; source extraction continues.


## 0.1.71: Worker preflight and empty source-plan recovery

A Florence motion failure log from 12:11 predates deployment of the v9 worker (12:12) and 0.1.70 portable artifact (12:16). Shared CLI changes were visible to an older running app/worker during deployment; motion-index-plan failed UNSUPPORTED_OPERATION after unnecessary original-path scans. The current v9 worker directly completed the exact failed preparation request. Unity CLI jobs now query actual worker capabilities and compare backend/version with the configured contract before reading game assets, logging executable/expected/actual identity and failing BACKEND_VERSION_MISMATCH explicitly. Do not report this as a confirmed missing-animation result or a character-only incompatibility.

A separate real defect was exposed after that: source-action-relations yielded nine CABs for the SSR0101 model, but they contained base SSR01 actions/props and other dependencies, with zero compatible clips. Related-address discovery is an incomplete hint, not a definitive closed candidate set. If it produces zero accepted motions after original-controller handling, search the remaining CABs automatically, reuse source facts and retain binding checks. Never blacklist a character/code or drop unresolved joint tracks merely to force these clips onto the rig. A broader search with no results still reports SOURCE_MOTIONS_NOT_FOUND. First/fallback plans and progress are retained separately, output file indices remain globally unique across rounds, and existing controller refs remain eligible. This recovery does not certify full coverage when a narrow plan already found some motions.

Florence appearance evidence is in reports/florence-investigation/appearance-comparison.json. Three stored SSR0101 exports use exactly the same original material parameter rows after order normalization. The standalone skin model contains six included renderers; two reused source objects contain ten, adding body/hair/cloth/cloth_trans lodm0 renderers alongside the six corresponding parts. Their source-render-context documents contain no switching groups or excluded paths. Do not label these as confirmed alternate costumes or infer battle/lobby roles from their names alone. Do not force one source instance's visibility onto another or repair it by character-name exceptions. Source pose, layer overlap and camera-dependent appearance must be distinguished from material differences.

Florence recovery evidence: the exact current v9 preparation operation completed; the nine source-related CABs produced zero compatible clips, with the base SSR01 full-body clip still missing 96 Transform channel bindings on this outfit (200 original skin bones were available, so this was not a missing-skin-proof failure). The production generic fallback then found 38 distinct current-outfit clips, including c_FlorenceSSR0101_Bedroom_0301, during the wider search. That verification-only Node process and its own native child were explicitly stopped after the root cause and positive recovery were established; no user app process was stopped, no production count limit was added, and 38 is NOT a whole-game total. See reports/florence-investigation/results.json. The regular packaged EXE startup/import/render check is separate from this native search.


## 0.1.72: Logical resource containers and context presence

Actual failure: c_FlorenceSSR0102_slg_skin_model selected table resource P1_body2 but its serialized replaceable-container list contains P1_body2_Fight, so exact-suffix-only lookup rejected the original defaults. No missing archive/key caused this failure. Existing MIT DollRemoldingLab source Model/ShoeNodeMatch.cs, Model/MeshName.cs and Migoto/PartPresence.cs establish that table resources own base plus Dorm/Fight context containers, with base and context presence additive. These are format-schema semantics, not universal game-name rules.

The protobuf-modular-resource-graph-v3 adapter now retains the complete reachable resource-token universe, including nondefault options, and whether it was completely read using explicit table links. SourceResourceGroups qualifies the owner using the original model stem and registered namespace shape. Longest OWNED key wins before testing selection; one base and one container per supported context are allowed. Duplicate contexts, another model stem, unknown suffixes and incomplete ownership for a context match fail rather than guess. Legacy opaque names retain exact-only behavior. No character id, source hash or install path is special cased; existing mesh/material/actor-skin checks remain.

Selected context containers preserve their renderer/context requirements. Existing serialized visibility is checked first and never overridden on a contradiction. A missing context write can be added only with explicit verified resource-schema witness, preserving the original fields and recording separate resourceContextEvidence; it is not claimed to have appeared in the serialized FightNodes/DormNodes list. The neutral AppearanceStateContracts compiler verifies complete writes. One SSR0102 selected body resource was absent from the separate original context list; this extra resource-selector evidence was needed to show it only in the correct context. Unresolved requirements still mark assembly failed. UI labels are neutral styles 1/2; runtime user customization is not claimed.

Evidence: reports/florence-ssr0102/final exports 17 meshes, eight default resources across three slots, ten source containers, and resolved-defaults plus resolved-contexts. The real viewer loaded the package without failed assembly, switched both states, and all five controlled renderer paths matched their contract (four enabled in fight, one in dorm). Viewer status unverified/warning concerns general fidelity and is not in-game pixel equivalence. Source tables tests: 11 checks; resource groups/contexts: 19 checks; real-viewer report/screenshots under reports/florence-ssr0102/viewer. No whole-game scan or animation claim. New isolated runtime unity-v10-part-contexts reuses validated shared source caches; old runtime jobs are preserved. Native backend: runtime2/context4; both portable and normal releases updated.


## 작업 공간 UI 회귀 (0.1.73)

`npm run test:workspace-ui`는 빈 상태, 기존 합성 모션 검색·재생, 포즈·모션 탭과 키보드 이동, 양쪽 패널 접기/복원, 긴 이름, 검사 펼침, 기존 스타일 선택, 가져오기/저장 라이브러리, 1280·1024·720 폭의 레이아웃을 검사한다. 실제 저장 모델은 reports/florence-ssr0102/final/character.charpack을 사용하며 새 게임 스캔이나 추출을 하지 않는다. 모델 존재가 전제이며 임의로 성공을 만들지 않는다. 결과와 캡처는 reports/ui-redesign에 기록한다.

`node harness/automatic-import.mjs`는 합성 IPC로 자동 감지·선택 전 무추출·부품 일괄 선택·취소·오류 복구를 확인한다. `node harness/ui-layout.mjs`는 긴 이름과 마우스/키보드 패널 크기 조절을 검사한다. 새 게임 지원이나 원본 품질 검증으로 해석하지 않는다.


## 다음 실측 주기 (2026-11-03)

현재 체크리스트의 단일 기준은 `docs/compatibility-roadmap.md`다. GF2 한 외형의 실제 UI 전체 흐름에서 단계별 시간, 앱/렌더러/작업기 메모리, 임시 디스크와 C 여유, 후보/처리/실패 수, 최종 모션 재생을 측정한 뒤 같은 방식으로 HIT2를 확인한다. 아직 이 전체 캠페인을 실행·통과했다고 표시하지 않는다. 기존 개별 하네스 통과와 정상 사용 전체 완주를 구별한다. 0.1.74의 버튼 UI는 철회됐고 활성 기본 버전은 0.1.76이다. 철회된 시험 코드는 experiments/florence-101-choice-pilot, 실제 원본 조사 자료는 reports/florence-101-choice-pilot에 보존한다.


## GF2 실제 UI 완주 실측 (2026-11-03)

`node harness/gf2-e2e-measure.mjs`는 실제 배포 앱·production IPC·실제 작업기로 Colphne SR0101 원본을 고정해 폴더 선택, 자동 목록 준비, 모델 열기, 모션 조사, 대표 클립 재생과 같은 입력의 재실행을 측정한다. 폴더 대화상자 응답만 자동화하고 IPC 결과를 대체하지 않는다. 개수/총량 상한이나 강제 시간 종료를 추가하지 않았다. 기본 실행에 장시간 실제 작업이 포함되므로 작은 단위 검사의 별칭으로 사용하지 않는다.

`harness/e2e-system-monitor.ps1`는 실제 앱 런처의 하위 프로세스, C/F 여유·페이지 파일, 작업 폴더를 읽기만 하며 약5초 간격으로 기록한다. 관측 피크와 순간 최대값을 구분한다. `-MaximumSamples 1`은 계측기 단일 샘플 점검용이다.

이번 결과: `reports/gf2-e2e/2026-11-03T08-54-59-359Z`. 정상 완료59개, 대표 호환 경로211트랙 클립 재생, 첫 전체505.47초/재실행6.95초. 상세 한계는 보고서와 docs/compatibility-roadmap.md를 따른다. 작업별 중간 용량은 첫 실행의 계측 오류로 빠져 있으며 수정 후 검증을 별도로 기록했다. 이번 결과를 HIT2, 모든 GF2 캐릭터·클립, 전체 조립 정확성이나 원본 게임 화면 검증으로 확대하지 않는다. 정상 캐시 갱신과 등록 updatedAt 갱신은 발생했으며 캐시/등록 경로/키/라이브러리 삭제는 호출하지 않았다.


## HIT2 실제 UI 실측 도구 (2026-11-03)

기존 GF2 측정 흐름은 선택적 사례 설정을 받아 다른 엔진에도 동일하게 사용할 수 있다. 설정이 없으면 기존 GF2 대상이며, HIT2는 다음처럼 실행한다.

```powershell
$env:STUDIO_E2E_CASE='harness/hit2-e2e-case.json'
node harness/gf2-e2e-measure.mjs
py harness/summarize-e2e.py hit2-e2e
```

실제 배포 앱의 정상 IPC와 원본 작업기를 사용한다. UI마다 외형 코드 선택 칸이 숨겨질 수 있으므로 보이는 칸만 선택한다. 대상 ID와 선택지 덤프를 기록하고, 검사 도구의 선택 실패와 추출 실패를 구분한다. 원본 이름은 측정 표본 지정에만 쓰며 제품의 추출·연결 규칙이 아니다.

`reports/hit2-e2e/latest.json`이 최신 실행을 가리킨다. `report.json`의 상태와 원본 로그를 확인하고, 실패한 계측 실행을 성공 자료로 포함하지 않는다. 전체 게임 모션 완전성·모든 클립 동작·취소 재시도는 정상 완주 하나로 대신 인증하지 않는다.


## 모션 export 구조 판별 회귀 (0.1.75)

`npm run test:motion-export-selection`은 실제 파서 타입·지연 읽기 객체를 사용하는 16개 검사를 수행한다. 혼합 패키지 보존, 커스텀 상속, 미확인/UObject/순환/오류 fallback, 메모리 압력 전달, 헤더만으로 본문 제외 가능 여부를 확인한다. 계약은 `docs/motion-export-selection.md`다. 실제 UI 검증은 `harness/gf2-e2e-measure.mjs`의 선택적 사례 설정을 사용하고 이전 모션 원본 파일과 수치까지 대조한다.


## 공통 원본 조회 계층 (0.1.76)

Unity v11과 Unreal v18이 `tools/native-worker/SourceLookup.cs`의 우선순위/후보 보존 정책을 공유한다. Unity는 변경 감지 가능한 catalog 스냅샷과 약한 참조의 CAB/입력 조회표를 작업 안에서 재사용한다. 원본 순서·독립 입력·모호성 오류·기존 캐시를 유지한다. `source-lookup-reuse` 로그와 `docs/shared-source-lookup.md`를 참조한다. 실제 성능과 트랙 보존은 별도 보고서로 판정한다.

## 공통 조립 증거의 운영 이관

`node --test tests/assembly-assessment.test.mjs tests/source-assembly-contract.test.mjs`는 운영·하네스의 동일 정책 사용, 원본 null/미해결 참조 구분, 포함/제외·독립 인스턴스·모션 전용 범위, 공개 작업 상태의 근거 전파를 검사한다. 전체 수용 구현의 통과 검사는 아니다.

`node harness/source-assembly-contracts.mjs`는 기존 사례 패키지의 저장된 원본 보고서를 읽기 전용으로 정규화한다. 보고서가 없는 패키지는 불명으로 남긴다. 원본 재스캔·새 변환·실제 뷰어 검사와 구분하며 결과는 `reports/unified-import/phase15-stored-source-contracts.json`에 기록한다. 과거 모델이 표시됐다는 사실만으로 빠진 원본 대응 증거를 채우지 않는다.

`node --test tests/candidate-geometry.test.mjs`는 실제 정점·면 범위·비유한 값·원본 포함 상태·정규화된 버퍼 접근과 판정의 범위를 검사한다. `node harness/candidate-geometry.mjs`는 합성 정상/손상 패키지를 실제 뷰어에 넣어 거부한 후보가 현재 모델과 GPU 자원을 보존하는지 확인한다. 결과는 `reports/unified-import/candidate-geometry/<실행시각>/result.json`에 기록한다.

`node harness/assembly-lifecycle-review.mjs`는 기존 사례 8개의 실제 뷰어 재열기·원본 바인드/Imported 정점 대응 기록·연속 교체를 확인한다. 새 게임 스캔이나 원본 외형 완전 조립의 인증이 아니다. `candidateGeometryDiagnostics`, `candidateAssemblyDiagnostics`, `sourceBindingEvidenceDiagnostics`는 명시적인 개발 하네스 모드에서만 제공한다.


## 조립·교체 실패 회귀 (0.1.77)

`node harness/assembly-lifecycle-review.mjs`는 `reports/assembly-review/cases.json`의 저장 모델 8개와 유효한 GLB의 잘못된 pose-follower 참조를 사용한다. 후보 관절 검증 실패가 기존 모델과 GPU 자원을 보존해야 한다. 최초 그림자 바닥 업로드를 검증용 모델로 준비한 후 닫기 기준을 기록하고, GF2/HIT2 반복 교체의 형상·재질·자원 일치를 검사한다. `node harness/assembly-reference-review.mjs`는 최신 결과와 저장 패키지의 포함 렌더러·재질 참조를 대조한다. 전체 캐릭터 조립/미포함 원본/게임 런타임 부착까지 인증하지 않는다.


## ZZZ 부속물 원인 분리 조사

`node harness/zzz-attachment-investigation.mjs`는 동일한 저장 glTF를 현재 앱과 독립적인 기본 GLTFLoader/AnimationMixer에서 비교한다. 결과와 가설의 한계는 `reports/zzz/investigation/README.md`를 따른다. 후속 `tools/investigate-zzz-source.py` / `tools/compare-zzz-track-evidence.py`는 두 배우의 지정 원본 블록에서 선택 관절의 상류 키를 다시 읽고 glTF와 대조한다. 게임 실행·임의 위치 보정·프로덕션 설정 변경을 하지 않는다. 결과는 원인 조사이며 원본 런타임 부착 복원 통과가 아니다.


후속 상태 비교: `node harness/zzz-playback-state-review.mjs`. 제자리 재생 켬/끔 원복·다른 클립 방문 후 복귀·반복 경계의 변환/범위를 대조한다. 이름 없는 노드는 순회 인덱스와 이름/종류/부모를 함께 확인한다. 2026-11-04 증거와 알파 분기 진단은 `reports/zzz/playback-state/2026-11-04-followup/`에 보존했다. 효과의 원본 알파 활성 분기를 인증한 검사가 아니다.


합성식 적용 실험: `node harness/zzz-compositing-experiment.mjs`. 생산 소스/기본 dist/EXE 대신 보고서 폴더의 격리 빌드를 사용하며 같은 실제 모델·자세·분기에서 정규화된 식의 동치, 미복원 RGB의 영향, 원복과 형상 보존을 대조한다. 이 실험을 원본 RGB·실행 시 분기 복원 성공으로 승격하지 않는다.

부품별 형상 분리: `node harness/zzz-part-matrix.mjs`, 카메라·제자리 재생 후속은 `node harness/zzz-part-matrix.mjs --motion-probe`. 결과 계약과 유효/무효 실행은 `reports/zzz/part-matrix/README.md`에 기록한다. 단일/배열 재질 표현을 보존하고 fixture/Unreal 양성 대조군, 프레임별 원복, 클립별 t=0 자세·형상, 생산 소스 해시를 검증한다. 마스크는 텍스처·알파·조명을 제외하므로 원본 재질 깜빡임 검사가 아니다. 깊이 해제·극소 스케일 확대는 진단만 하며 제품 규칙으로 사용하지 않는다. `tools/inspect-zzz-control-references.py`의 정렬된 포인터 후보는 확인된 필드와 구별한다.

작은 부품 실제 재질 비교: `node harness/zzz-small-part-shading.mjs`. 동일 자세·카메라에서 기준/그림자 제외/대상 조명 제외/다른 메시 제외를 비교한다. 각 프레임 원복·정지 3회 출력·소스 해시를 검사하고, 대상 정점 방향의 한정된 광선으로 앞을 가리는 메시를 기록한다. 광선 비율을 전체 표면 가림 비율이나 관통 증명으로 쓰지 않는다. 현재 검사의 한계와 미수리 상태는 `reports/zzz/small-part-shading/README.md`에 기록한다.

ZZZ 스캔 경로 누락 사례: `reports/zzz/scan-routing-20261104/README.md`. 일반 가져오기의 SDK/엔진 객체 372개와 게임 Blocks 항목 0개는 캐릭터 스캔 성공이 아니다. 기존 AnimeStudio 단일 블록 판독 성공 및 저장 charpack 렌더 성공을 일반 폴더 가져오기 성공으로 대신 인증하지 않는다. 판독기 연결 수정 후에는 실제 앱의 폴더 선택→원본 캐릭터→선택 추출까지 같은 문맥으로 검증해야 한다.

통합 입력 계획 회귀: `npm run test:import-pipeline`, `py -m unittest discover -s tests -p test_unity_cab_plan.py -v`. 확장자 변경·복수 판독 후보·프로필 탐색 필요·미해결 컨테이너와, 동일 CAB의 서로 다른 내용·64비트 구간·순환·명시 클립·원본 순서를 확인한다. 계획 수립과 전체 입력 판독/외형 조립 성공을 구분한다.

명시 다중 판독 실행: `node harness/routed-index.mjs <요청.json>`. 실제 네이티브 Unity 워커 v12와 AnimeStudio 호스트를 작은 명시 입력들로 순차 실행한다. 출처별 참조 목록, 원본 ID와 카운트를 확인한다. 기본 앱의 자동 계획/등록/UI를 인증하지 않으며 실행 범위·남은 미완료는 `reports/unified-import/README.md`에 기록한다. 페이지·외형 캐시와 메모리/디스크 혼합 목록 회귀는 `tests/reader-inventory.test.cjs`, 실행기 회귀는 `tests/reader-index.test.mjs`다.

선택 CAB 실제 본문 시험: `py harness/anime-source-selection.py --record <작은_의존성없는_CAB_레코드.json> --out <보고서.json>`. 선택한 내용·원본 구간을 대조한 뒤 본문을 읽고 변경된 해시와 잘못된 구간의 거부를 확인한다. 원본 설치 자료와 선택 판독기 런타임이 필요한 선택 검사다. 게임별 고정 경로나 캐릭터 카탈로그를 테스트 코드에 내장하지 않는다. 실제 실행 결과와 전체 보호 블록 색인/사본 충돌은 `reports/unified-import/anime-reader-api-probe/README.md`에 기록한다. 이 검사를 일반 앱 모델 내보내기 성공으로 승격하지 않는다.
