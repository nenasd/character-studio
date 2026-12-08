# Character Studio — AI 추출·뷰어 가이드

실행 비용·검색 범위·재시도·검증 장부는 [실행 규칙](docs/execution-protocol.md)을 따른다. Git은 사용하지 않는다. 이 규칙은 기존 목표와 판정 기준을 낮추지 않는다.

통합 구조 변경 전에는 [통합 설계](docs/unified-import-design.md)와 [이행·검증 계획](docs/unified-import-plan.md)을 먼저 읽는다. 실제 범위는 [진행 기록](reports/unified-import/README.md)의 최신 절을 따른다. phase13에서 ZZZ의 운영 폴더 UI→원본 외형 선택→모델→선택 의존성 모션 66개와 기존 라이브러리의 오프라인 저장·재생을 검증했다. 공통 조립 수용, 기존 게임 정합성, 큰 입력 자원/재연결, 배포본을 포함한 전체 통합은 미완료다. 개발용 변환이나 한 표본의 성공을 모든 게임의 복원 성공으로 대신하지 않는다.

사용자용 설치 폴더 작업은 `GameImports`→입력별 판독 계획→`extract-game` 경로로 진행한다. `legacy-catalog`·게임별 직접 추출 스크립트는 기존 결과 비교용이며 새 UI의 필수 준비 목록으로 쓰지 않는다. 판독기는 선택 모델의 원본 문맥을 모션까지 유지한다. `motionSearchModes`로 지원 범위를 표시하며 선택 의존성 조사를 설치 전체 조사로 부르지 않는다. 뼈·모프 복원과 엔진 제어/가산 조합 재현은 `motionAssessment`에서 구분한다.

모션 배치의 출력 개수만 줄여 메모리를 보호했다고 보고하지 않는다. phase14는 원본 객체 ID로 디코딩할 클립 헤더를 먼저 선택하며 미선택 본문은 만들지 않는다. 계층 전용/전체 모델 읽기의 기본 범위는 유지한다. 컨테이너 검증·RAW CAB 메모리는 별도이며, 본문 선택과 전체 작업 메모리 측정을 혼동하지 않는다. [실제 데이터 보존 대조](reports/unified-import/phase14-selective-clip-bodies.json)를 따른다.

공통 렌더링 품질과 스튜디오 환경 조절은 `docs/common-render-quality.md`를 따른다. 환경 반사 개선을 원본 셰이더·라이트맵 또는 최고 원본 해상도 복원 성공으로 보고하지 않는다.

현재 점검 우선순위와 실제 검증 완료 조건은 `docs/compatibility-roadmap.md`를 먼저 확인한다. 현재 구조화 소스·배포 기준은 0.1.83이다. 실제 배포 앱·독립 포터블과 고정 원본 보존 검증을 마쳤다. 구조화 범위와 실제 검증은 docs/import-job-architecture.md 및 진행 기록의 구조화 절을 따른다. 원본 외형·셰이더·모션 복원의 기존 미완료는 별도다. 버전 번호만으로 포함 기능을 추정하지 않는다. 플로랜스 버튼 UI 시험은 철회됐다. 부분 조사·합성 회귀·기존 패키지 표시는 전체 앱 흐름의 완주 실측과 구분한다.

## 공통 조립 원칙과 성공 판정

추출·조립 변경 전 `ASSEMBLY_GUIDELINES.md`를 읽는다. 개별 게임은 공통 관계 해석을 발견·검증하는 사례다. 목표는 원본 근거를 최대한 찾아 실제 조립 성공률을 높이는 것이며, 게임 이름별 예외를 늘리거나 실패 표시만 추가하는 것으로 끝내지 않는다. 메시 생성과 원본 캐릭터 구성 복원을 구분한다. 직접 참조가 비어 보이면 버전별 레이아웃과 원본 바이트를 먼저 대조한다. 실제 빈 참조일 때 프리팹·컴포넌트·설정·리소스 연결 정보를 조사한다. 이름은 후보 근거로 사용하며 골격·부품·재질 슬롯·텍스처 연결을 검증한다.

완료 보고에는 파일 읽기/형상 출력/연결 복원/부품·재질·골격 검증/실제 뷰어 표시/모션/원본 화면 재현의 범위를 구분한다. 재질 0개나 원본 메시 참조 누락을 메시 출력 성공으로 덮지 않는다. 부분 조립은 목표 달성 실패로 판정하며, 조사 완료와 조립 성공을 구분한다. 단색·정적 모델의 정당한 면제는 근거를 남긴다. 현재 판정 하네스는 검증 보조이며 앱 자동 조립 기능 완성으로 보고하지 않는다. 실행과 한계는 `HARNESS.md`의 원본 조립 증거 검증을 따른다.

## 추론과 반증을 우선하는 작업

구조 변경 전 `docs/import-contract-reasoning.md`와 `ASSEMBLY_GUIDELINES.md`의 구조 계약 규칙을 읽는다. 자산/배치 인스턴스, 원본 소유자의 대안 문맥, 다단 부모, 탐색의 불명 경계, 스키마 의미, 초기 포즈와 모션을 구분한다. 연결 목록을 만들었다는 이유만으로 원본 외형 계획이 완전하다고 가정하지 않는다.

`npm run test:assembly-policy`는 하네스 판정기의 회귀, `npm run test:import-contracts`는 메모리 반례와 미실행 설계의 진단이다. 후자가 known-gaps/종료 2이면 보고서의 열린 문제를 그대로 보고한다. test:components 통과만으로 구조 계약이나 새 게임의 전체 외형 성공을 주장하지 않는다. 합성 반례·소스 확인·역사적 원본 검증·새 원본 재추출을 구분하며 같은 원인의 변형을 여러 신규 버그로 세지 않는다.

이번 유형의 가이드/하네스 작업에는 프로덕션 변경·새 스캔이 필요하지 않을 수 있다. 미지원 사례를 더 많이 차단한 것만으로 조립 성공률을 높였다고 보고하지 않는다. 사실·가설·반증 방법과 남은 불확실성을 먼저 정리한다.

## Unity 원본 계층·스킨 복원

`docs/unity-source-assembly.md`를 참조한다. 원본 타입 트리 또는 지원되는 release 버전 스키마로 렌더러 필드를 읽고, 전체 바이트 길이와 메시·재질·관절 타입 참조를 검사한다. 메시가 없는데 같은 이름의 첫 메시를 붙이는 것으로 성공을 만들지 않는다. 골격 참조를 포함하는 가장 가까운 원본 계층으로 조립 범위를 확장할 수 있으며, 무관한 리그는 합치지 않는다. source-skin-bindings.json은 원본 메시-local inverse bind와 렌더러 world 변환을 뷰어에 전달한다. 원본 연결과 실제 화면/스킨 경계를 함께 확인한다. 같은 파일 이름과 실제 참조 재질 이름이 다를 수 있다.

## 범게임 모델 목록과 분류의 역할

게임 폴더 가져오기는 캐릭터 후보가 있으면 `캐릭터·외형 트리`를 기본으로 사용한다. 분류 → 캐릭터 코드 → 외형의 3단계로 고르며 페이지나 개수 상한을 적용하지 않는다. 분류 근거가 없으면 기타·미분류에 유지한다. 전체 모델 검색과 원본 전체 보기로 모든 원본에 계속 접근할 수 있다. 엔진이 보고한 SkeletalMesh·StaticMesh·Animator·GameObject·Mesh 종류를 보존하며, 얼굴·헤어·무기·보조 메시나 모르는 내부 이름이라는 이유로 제외하지 않는다. 플레이어·NPC 등의 경로 분류와 캐릭터·외형 묶음은 검색을 돕는 후보 정보다. 원본 종류가 미확인이면 `원본 전체 · 미분류 포함`에서 패키지를 선택해 확인한다. 분류 실패를 모델 부재로 간주하지 않는다.

Unity에서는 애니메이터 아래 하위 렌더러와 그 상위 계층도 각각 목록에 남긴다. 원본 객체 ID·메시 ID·부모·자식 참조를 연결 근거로 유지한다. 참조하는 GameObject를 찾지 못한 Mesh는 목록에 표시하되 계층·골격·재질을 복원했다고 간주하지 않으며 불러오기를 차단하고 사유를 표시한다. 원본 참조로 확인된 부품 후보는 이름·폴더 유사성보다 우선하지만, 참조 자체가 스타일이나 스킨 호환성을 보장하지는 않는다.

게임 라이브러리는 저장한 모델·텍스처·모션만 보여주는 오프라인 저장소다. 게임 원본의 전체 목록은 게임 폴더 가져오기로 조사한다. 이전 게임별 준비 목록은 앱에서 사용하지 않는다. 원본 메시 수와 게임의 변신·클래스 수는 다르며 Blueprint·데이터 테이블·공유 메시·재질 변형의 참조를 함께 해석한다. 자세한 저장 규칙은 `docs/saved-library.md`를 따른다.

## 분류 목록이 비었을 때

같은 AssetRegistry.bin 경로가 여러 컨테이너에 존재할 수 있다. 경로 문자열만으로 CreateReader를 반복 호출하면 우선 선택된 사본만 여러 번 읽게 된다. Files.TryGetValues로 사본을 구하고 각 GameFile의 CreateReader로 직접 읽는다. 우선순위가 높은 레지스트리의 패키지 종류를 유지하면서 하위 사본에서 빠진 패키지만 보완한다. 모든 사본은 현재 마운트된 패키지 목록과 대조한다. 진단에는 컨테이너·읽기 순서·원본 레코드 수·연결 수·새로 보완한 패키지 수를 남긴다. 작은 패치 레지스트리를 전체 목록으로 간주하지 않는다.

빠른 외형 확인 설정은 모션 추출에만 적용되며 플레이어·몬스터 분류를 생략하지 않는다. 캐릭터 후보가 사라졌다면 원본 패키지 수와 원본 종류 미분류 수를 함께 확인한다. AssetRegistry의 /Game 경로는 해당 레지스트리의 프로젝트 문맥으로 실제 패키지에 연결한다. 게임과 보조 실행기의 프로젝트가 함께 있는 설치본에서 파서가 처음 고른 프로젝트를 모든 레지스트리에 적용하지 않는다. 여러 프로젝트의 같은 별칭이 모호하면 임의로 연결하지 않는다. registryDiagnostics에는 레지스트리별 원본 레코드 수·연결 수·미연결 수를 기록한다. 분류 변경 시 이전 분류의 검색어는 초기화한다. 업데이트 후 기존 미분류 색인을 재사용하지 않도록 추출기 바이너리 서명으로 캐시를 구분한다.

## 빠른 외형 확인과 모션 탐색

게임 폴더 가져오기의 언리얼·Unity 추출은 `빠른 외형 확인`이 기본이다. 메시·텍스처 품질과 명시적으로 선택한 부품을 유지하고 애니메이션 탐색만 생략한다. 결과의 모션은 0개이며 관절 조작으로 외형·부품 연결을 먼저 확인할 수 있다. 모션이 필요하면 왼쪽 애니메이션 영역의 `현재 모델의 모션 불러오기`를 누른다. 추출 기록의 원본 모델과 스켈레톤을 다시 확인하고 모션만 요청한다. 메시·텍스처는 다시 추출하지 않고 관절·애니메이션만 담은 경량 패키지를 현재 모델에 추가한다. 포즈·선택 관절·카메라는 유지한다. 같은 스켈레톤의 공용 모션이 포함될 수 있으며 해당 캐릭터 전용 모션이라는 의미는 아니다. 진행률·취소와 모델 변경 시 늦은 결과의 적용 거부를 지원한다. 이전 버전 패키지는 출처가 없어 버튼이 비활성화될 수 있으므로 빠른 확인으로 다시 준비한다. Unity에서도 동일한 버튼을 사용한다. Animator·Animation의 원본 참조와 선택 모델 계층의 비모호한 바인딩 경로로 연결하며, 모션 전용 작업은 인메모리 렌더러 연결을 제거해 메시·텍스처 변환을 건너뛴다. 원본 참조와 호환 경로 연결은 목록에 구분해 표시한다.

색인 방식은 이미 조사한 AssetRegistry 종류 중 텍스처·음향·재질·일반 메시 등으로 분류된 패키지를 모션 조사에서 제외한다. AnimSequence, 미분류, 사용자 정의 종류는 유지하며 개수 제한은 없다. 커스텀 패키지나 불완전한 분류에서 모션이 빠지면 `모든 패키지 정밀 조사`를 선택한다. 정밀 조사는 전체 패키지를 열기 때문에 오래 걸릴 수 있다. 요청의 motionSearchMode와 motionsDeferred를 추출 기록에서 확인한다. 빠른 확인을 애니메이션 추출 성공으로 보고하지 않는다. 기존 게임별 라이브러리는 별도 어댑터 경로다. source.importJob이 없는 이전 패키지나 게임별 패키지가 일반 폴더 추출 출처를 가진다고 가정하지 않는다. 게임별 특수 파일의 모션 전용 호환성은 별도로 검증한다.

## 모듈형 얼굴·헤어와 목록 분류

게임 폴더 가져오기에서 리소스 목록을 조사한 뒤 `후보 분류`로 플레이어·NPC·몬스터·탈것·펫·미분류를 구분한다. 이는 PC, NPC, Mon, Vehicle 등의 원본 경로 근거이며 사람 형태를 판별한 결과가 아니다. 플레이어 경로의 동물형 변신도 있을 수 있다. `발견된 모델 전체`에는 분류에서 제외한 무기와 개별 부품도 보존한다. 검색은 캐릭터뿐 아니라 외형 후보의 내부 코드에도 적용된다.

얼굴과 헤어가 별도인 게임에서는 몸체만 추출하면 얼굴 전체가 빠질 수 있다. Face/Hair 디렉터리, Body 아래 BD/HD 디렉터리는 부품 후보를 찾는 근거로 사용한다. BD·HD·FC·HR의 의미를 모든 게임의 보편 규칙으로 단정하지 않는다. 머리·헬멧 슬롯은 얼굴 프리셋과 구분하며 머리 슬롯만 선택한 결과를 얼굴 연결 완료로 취급하지 않는다.

1. 게임 폴더를 선택한다. 엔진·명시적 버전 메타데이터를 확인하고 리소스 목록을 자동 조사한다. 암호화 키가 필요하면 지원되는 정적 키 탐색과 실제 디렉터리 검증을 한 번 수행한 뒤 목록을 다시 읽는다.
2. 플레이어블·NPC·몬스터 등의 분류와 캐릭터·체형을 고른다. 여러 외형이 있으면 원하는 모델을 선택한다. 모델·얼굴·머리·헤어의 선택은 아직 추출을 시작하지 않는 임시 구성이다. **선택한 모델·구성 불러오기**를 누르면 모델 확인·부품 검사·모션을 제외한 빠른 추출을 한 번에 수행한다. 목록을 채운 것만으로 첫 모델을 추출하지 않는다.
3. 모션은 모델을 연 뒤 왼쪽 `현재 모델의 모션 불러오기`에서 별도로 요청한다. 가져오기 화면에서 모션 포함 추출을 요구하지 않는다.
4. 별도 프리셋을 바꾸려면 `얼굴·머리·헤어 변경 (선택)`에서 고른다. 프리셋 변경 후 불러오기를 누를 때 실제 부품 연결 조사를 자동으로 수행한다. 같은 원본 스켈레톤의 명시적 선택 부품은 공유 뼈 방식으로 검사하고 재조립한다. 독립 리그의 관절·소켓이 모호할 때만 연결 대상을 선택한 뒤 다시 불러오기를 누른다. 원래 프리셋을 모르는 얼굴·헤어는 임의로 선택하지 않는다.
5. 자동으로 판별하지 못한 엔진·버전, 찾지 못한 키 등은 `고급 설정·문제 해결`에서 처리한다. 버전 선택 또는 키·매핑 파일 연결 후 자동으로 목록 조사와 보류 모델 열기를 이어간다. 형식이 지원되지 않거나 키가 없으면 이유를 알리고 멈추며 성공으로 위장하지 않는다.
6. 결과의 얼굴·헤어 상태와 화면을 확인한다. 경로 유사성, 뼈 호환성, 실제 원본 커스터마이징 일치는 서로 다른 검증이다. 첫 후보를 기본 얼굴·기본 헤어로 인증하지 않는다.

별도 얼굴 후보가 없는 동물이나 일체형 모델은 얼굴 포함 여부가 처음에는 미확인이다. 화면에서 확인한 경우에만 `현재 메시 안에 얼굴이 포함됨`을 선택한다. 얼굴·헤어가 없는 외형도 직접 확인 상태를 기록할 수 있다. 미확인 몸체만 미리보기는 허용하되 이를 완성된 캐릭터로 보고하지 않는다. 패키지의 faceAudit와 hairAudit는 이 근거와 선택 상태를 유지한다.

## 1. 목적과 적용 범위

게임 설치 파일에서 캐릭터·장비·코스튬·모션을 조사·추출하고 Character Studio에서 검증하기 위한 공통 절차다. 특정 사용자, 컴퓨터, 설치 경로 또는 이전 대화에 의존하지 않는다.

뷰어는 공통 모델·관절·모션 기능을 담당하고 원본 파일 해석은 게임별 추출 어댑터가 담당한다. 엔진이 같아도 파일 형식·버전·압축·암호화·애니메이션 인코딩·런타임 부착 규칙이 다를 수 있다. 설치 폴더를 받았다는 이유만으로 해당 게임을 지원한다고 가정하지 않는다.

```text
설치 파일 조사 → 원본 인덱스 → 캐릭터·부품 참조 연결
→ 모델·모션 추출 → 공통 포맷 변환 → 부품·품질 검사
→ .charpack 패키징 → 뷰어 로딩 → 실제 화면 검증
```

## 2. 환경 확인

다음 값은 현재 환경에서 확인하거나 사용자에게 제공받는다. 이전 작업의 경로를 재사용하지 않는다.

| 변수 | 의미 |
| --- | --- |
| WORKSPACE | Character Studio 소스와 추출 도구 폴더 |
| GAME_ROOT | 대상 게임 설치 폴더 |
| OUTPUT_ROOT | 산출물·캐시·보고서 출력 폴더 |
| GAME_ID | 대상 게임 어댑터 식별자 |
| GAME_VERSION | 설치본 버전 또는 파일 해시 기준 |

README.md, package.json, 어댑터 문서와 실제 스크립트 인자를 먼저 확인한다. 필요한 Node.js·Python·엔진별 도구·런타임을 확인한다. 뷰어 EXE만으로 새 추출 환경까지 포함됐다고 가정하지 않는다.

설치 파일은 읽기 전용으로 유지하고 산출물은 별도 폴더에 기록한다. 임시 폴더는 충분한 공간이 있는 위치로 설정한다. 로컬 키·인증 정보는 가이드·로그·패키지에 포함하지 않는다.

일부 제공 스크립트는 환경별 경로 설정을 요구한다. 기본 경로가 현재 환경에도 맞는지 확인하고 설정 인자나 로컬 설정을 연결한다. 존재하지 않는 인자를 임의로 만들어 실행하지 않는다.

## 3. 원본 조사와 분류

암호화 색인이 확인되면 앱의 설치 파일 키 탐색·검증 기능을 사용할 수 있다. 이 기능은 공개 키 이력이나 게임 이름 대신 선택 폴더의 PE 상수·연속 정수 저장 명령·명시적인 키 설정 텍스트를 후보 근거로 사용한다. 실제 디렉터리 마운트 성공 후에만 로컬 연결 키로 승격하고 목록 조사를 재시도한다. 읽기 범위·후보·검증 결과는 자동 키 탐색 근거에서 확인한다. 키 본문은 가이드·로그·공개 보고서에 복사하지 않는다. 검색 실패를 키 부재의 증명으로 해석하지 않으며, 정적 탐색으로 해결하지 못한 난독화·런타임 키·커스텀 암호화는 별도 작업으로 남긴다. 자세한 범위는 docs/static-key-discovery.md를 따른다.

가져오기의 엔진 자동 감지 성공과 버전 확인 성공을 구분한다. 명시적인 Build.version·PE 리소스 릴리스 브랜치가 있으면 버전 근거와 함께 사용하며, PAK 포맷 번호를 엔진 버전으로 해석하지 않는다. 버전 미확인 시 리소스 목록 조사는 컨테이너 디렉터리만 읽는 단계다. 이를 모델·AssetRegistry·모션 해석 성공으로 보고하지 않는다. 고급 설정의 게임별 파서 프로필은 검증된 앱 지원 목록이 아니다. 실패 시 사용자에게 앱의 현재 단계·오류·다음 조치를 안내하고, 설치 경로를 직접 대신 조사하지 말라는 요청이 있으면 합성 컨테이너 하네스로 기능만 검증한다.

일반 폴더 가져오기는 설치 경로를 등록하고 다시 열 수 있다. 목록 생성 후 캐릭터·외형 후보를 선택하거나 원본 모델 전체 보기로 전환한다. 캐릭터 그룹은 내부 이름·코드를 보조 근거로 묶은 후보이며, 원본 객체 ID가 다른 항목은 같은 이름이어도 유지한다. 게임의 직업·스킨 소유 관계나 아이템 희귀도까지 확인한 것으로 해석하지 않는다.

공용 헤어 풀은 여러 캐릭터에서 같은 원본을 후보로 참조할 수 있다. 자동 선택하지 않으며, 선택 후 연결 조사에서 실제 공유 관절·기준 포즈 또는 명시적인 원본 관절·소켓을 확인한다. 연결 성공과 원래 헤어스타일 선택의 정확성은 별개다. 무기는 선택 사항이고, 몸체 외형을 바꾸는 의상·장비는 필요한 부품으로 취급한다.

일반 추출 결과의 `manifest.hairAudit`와 `hair-audit.json`은 원본 참조 연결, 선택한 공용 부품, 사용자 확인에 의한 몸체 내 포함·원래 없음, 미확인, 원본 참조 누락을 구분한다. Unity는 원본 렌더러·메시 참조·활성 상태를 함께 기록한다. 헤어 역할 판별은 이름에 의존하는 후보 판단이므로 이름이 불명확하거나 몸체에 통합된 헤어를 자동으로 확정하지 않는다. 활성 헤어의 실제 메시 참조가 해석되지 않으면 정상 완료로 패키징하지 않는다. 미확인 상태의 미리보기에는 경고를 유지한다.

1. 엔진·컨테이너 형식·버전을 확인하고 호환되는 기존 로더를 선택한다.
2. 원본 식별자·컨테이너·내부 경로·객체 ID·의존성을 인덱스에 보존한다.
3. 몸체·얼굴·머리카락·의상·무기·부속 메시·스켈레톤·모션을 실제 참조로 연결한다.
4. 이름 검색으로 얻은 후보와 원본 참조로 확인한 구성을 구분한다.

같은 이름이 다른 컨테이너·버전·외형에 반복될 수 있다. 이름만으로 중복을 합치지 않는다. 64비트 객체 ID는 JavaScript/JSON 경계에서 10진 문자열로 보존한다.

공통 분류는 직업 외형 / Equipment / Costume·Skin / 미확인 후보를 구분한다. 장비 슬롯·등급·현지화 이름은 해당 게임의 원본 테이블에서 연결한다. 숫자 폴더, GradeN, 파일 순서를 일반·희귀·영웅 등의 등급으로 추측하지 않는다. 직업 등급과 아이템 희귀도도 분리한다. 미확인 등급은 미확인 폴더에 유지한다.

공통 계약은 desktop/inventory.cjs, 확장 방법은 docs/inventory-adapters.md를 참고한다. 새 게임 어댑터는 원본 ID·분류·등급 근거·슬롯·부품 참조·추출 recipe를 제공한다. 다른 게임의 등급표나 소켓 이름을 그대로 복사하지 않는다.

## 4. 추출 절차

### 부품 구성

머리카락·무기가 몸체와 같은 폴더에 있다고 가정하지 않는다. 별도 공용 에셋, 소켓 부착, 추가 스킨 메시 또는 본체 안의 일부 기하로 존재할 수 있다.

원본 액터/프리팹/Blueprint의 메시 참조, 본·스킨·바인드 행렬, 부착 대상·로컬 변환, 재질·텍스처·투명도, 활성 상태·표시 키를 확인한다. 게임 전용 부착·본 보정·물리·LOD 제어 컴포넌트도 별도로 기록한다.

Hair 파일이 없다는 이유만으로 누락이라 판단하지 않는다. 반대로 몸체 하나가 있다는 이유만으로 완성됐다고 판단하지 않는다. 공용 부품 후보를 원본 연결 근거 없이 자동 부착하지 않는다.

메시 이름의 접두사만으로 형식 지원을 차단하지 않는다. 원본 Renderer/컴포넌트의 객체 참조와 LOD·컨테이너 경로를 따라 실제 메시를 확인한다. 스킨이 기본 외형의 부품을 참조하면 해당 소스를 의존성 후보로 읽되, 기본 모델 전체를 합치지 않는다. 공통 구조는 docs/source-reference-extraction.md를 참고한다.

### 모션

기본은 선택한 캐릭터/체형/직업/외형에 연결된 원본 모션 전체다. 테스트용 몇 개만 기본 출력하거나 임의 개수 상한을 두지 않는다. 사용자가 부분 추출을 요청한 경우에만 일부를 선택하고 전체·선택·누락 수를 보고한다.

원본 이름·경로/객체 ID·대상 스켈레톤·FPS·프레임 수·바인딩을 보존한다. 공유 컨트롤러와 외형 전용 모션도 조사한다. 없는 걷기·이모트를 합성하거나 다른 동작의 이름만 바꾸어 원본으로 표시하지 않는다. 인덱스에 없는 동작까지 복원했다고 주장하지 않는다.

### 제공 도구 사용

현재 프로젝트에는 HIT2용 UEViewer/UModel 연결 코드와 ZZZ용 AnimeStudio 계열 연결 코드가 있다. 모든 Unreal/Unity 게임을 지원한다는 뜻은 아니다.

아래는 명령 형식이다. <...>는 실제 값으로 치환하며 그대로 실행하지 않는다. 프로젝트 루트에서 실행한다.

```text
node tools/extract-hit2-entry.cjs --entry <카탈로그_ID> --game-root <GAME_ROOT> --output <출력.charpack>
node tools/extract-zzz-entry.mjs --character <캐릭터_ID> --variant <외형_ID> --output <출력.charpack>
```

ZZZ 명령은 기존 인덱스/recipe의 설치 경로를 사용한다. 설치 위치나 버전이 다르면 인덱스와 로컬 설정을 먼저 갱신한다. --dry-run이 제공되면 선택 계획부터 확인한다. 실제 지원 인자는 도구의 도움말 또는 소스로 확인한다.

게임별 구현 자료: tools/prepare-hit2.py, tools/export-unity.py, tools/unity_gltf.py, extraction/zzz/README.md. 부품 검사는 tools/component_audit.py, tools/unity_components.py를 참고한다.

## 5. 변환과 품질 보존

설치본에 실제 제공된 가장 높은 상세도 메시와 최대 가용 텍스처 mip를 우선한다. 임의로 다운스케일하지 않는다. 상위 mip가 제거됐다면 선언 해상도와 실제 가용 해상도를 구분해 기록한다. 단순 확대를 원본 품질 복원으로 표시하지 않는다.

가능하면 원본 데이터와 뷰어용 변환본을 함께 보존한다. 부동소수/HDR 텍스처를 8비트 PNG로 표시할 때는 정밀도 차이를 기록한다. 해상도 보존이 원본 셰이더·조명·후처리·VFX 재현을 의미하지는 않는다.

변환 시 확인할 항목:

- 좌표계·단위·부모 변환과 바인드 행렬의 행/열 벡터 규칙.
- 서브메시의 지역 인덱스와 정점 오프셋.
- 절대 모프 위치와 상대 델타의 차이.
- 쿼터니언·보간·스케일·활성/표시 키.
- 메시·부품·텍스처·모션의 누락.

이 프로젝트의 Unity 연결 코드는 IImported 행렬 전치, 절대 모프의 델타 변환, BaseVertex 적용을 수행한다. 다른 로더에도 같은 규칙이 맞다고 가정하지 말고 데이터 계약을 확인한다.

캐시는 원본 식별자·버전/해시, 선택 부품, 모션 목록과 변환기 버전에 연결한다. 변환기 수정 뒤 이전 결과를 그대로 재사용하지 않는다. 공유 런타임 파일을 실행 중 덮어쓰지 않는다.

## 6. 패키징과 검증

.charpack은 모델·텍스처·모션과 manifest.json을 포함하는 공통 패키지다. docs/charpack.schema.json을 참고한다. 준비한 산출물만 패키징한다.

```text
node tools/pack-character.mjs --input <준비_폴더> --manifest <준비_폴더/manifest.json> --output <출력.charpack>
```

| 단계 | 확인 내용 |
| --- | --- |
| 구조 | 파일·버퍼·정점·인덱스·스킨·본·모션 참조 |
| 부품 | 원본 구성과 출력 비교, 부착·재질·투명도 |
| 품질 | LOD, 최대 가용 mip, 해상도·정밀도·원본 보존 |
| 동작 | 실제 뼈 변화, 전체 모션, 배속·포즈·루트 이동 |
| 화면 | 대기·이동·공격·이모트의 분리·뒤틀림·깜빡임 |

수치가 유한하거나 참조가 연결돼도 화면은 잘못될 수 있다. 실제 렌더링을 확인한다. 게임 전용 런타임이 필요하지만 구현되지 않았다면 미해결 항목으로 남긴다. 특정 캐릭터의 임의 오프셋·숨김을 일반적인 해결책으로 보고하지 않는다.

상태는 검사 범위와 함께 기록한다. passed는 명시한 검사 통과, warning은 미확인 범위 존재, failed는 확인된 검사 실패다. 데이터·도구 부족이나 요구사항 일부 충족은 원인과 남은 작업을 기록한다. 캐릭터 조립의 수용 판정에서 부분 조립은 실패다. partial·unverified는 실패의 진단 구분이며 성공 등급이 아니다.

검사 명령은 package.json, 판정 기준은 HARNESS.md에서 확인한다. 실제 게임 검사에는 현재 환경의 패키지 경로를 지정한다. 합성 샘플 통과를 실제 게임 통과로 대체하지 않는다. 실패한 준비 결과를 정상 패키지로 발행하지 않는다.

## 7. 뷰어 사용

일반 원본 폴더는 **게임 폴더 가져오기**로 분석한다. 형식/버전 확인 → 전체 원본 색인 → 모델 선택/참조 확인 → 추출 → 뷰어 검증 순서를 따른다. 설치·키 파일 형식·백엔드별 실제 범위는 `docs/folder-import.md`를 읽는다. 일반 모델 출력과 게임별 캐릭터 전체 부품 조립을 구분하고, 감지/색인 성공을 완전한 게임 지원으로 보고하지 않는다.

일반 Unity 모델은 이름이 중복되어도 원본 CAB·객체 ID로 선택한다. 모션의 원본 참조와 경로 호환만 확인한 독립 모션을 구분하고, 숨김 부품 표시 옵션과 원본 활성 상태를 결과에 기록한다. 언리얼 별도 부품은 조사된 후보 중에서 선택하며 공유 뼈의 기준 포즈 또는 원본 소켓/명시적 본 연결을 검사한다. 수동 조립을 게임 원래의 외형 조합으로 확정하지 않는다.

1. 게임 폴더 가져오기로 원본을 조사하거나 모델 파일 열기로 준비된 패키지/모델을 연다. 외부 텍스처·버퍼가 필요하면 함께 제공한다. 게임 라이브러리에는 현재 모델과 추가한 모션을 저장하며, 이후 원본 게임 없이 다시 열 수 있다.
2. 모션을 고르고 배속·반복·프레임 이동을 조절한다. 제자리 재생은 선택 루트의 이동 보정이며 게임 이동 시스템 전체의 재현은 아니다.
3. 관절을 선택해 회전 핸들 또는 XYZ 오프셋으로 포즈를 조절한다. 포즈 저장/복원은 동일 모델 식별자를 기준으로 적용한다.
4. 보조 흔들림은 앱의 스프링이다. 원본 게임의 의상·충돌·물리와 구분한다.
5. 추가 조명의 이동 핸들을 드래그하거나 위치 숫자를 바꾼다. 밝기·색상·켜기/끄기·초기화를 지원한다.
6. 부품·품질 경고를 확인한다. 추출기 수정 후 부품 재검사·다시 추출로 준비 결과를 갱신한다.
7. 장착 소켓이나 호환표가 미연결인 장비는 목록에 있어도 장착 지원으로 간주하지 않는다.
8. 왼쪽 패널 경계를 좌우로 드래그해 폭을 조절한다. 폭은 저장되며 경계를 더블클릭하면 기본값으로 돌아간다. 경계에 키보드 초점을 두고 좌우 화살표로도 조절할 수 있다.

현재 지원 범위는 README.md에서 확인한다. 게임별 조사 기록과 개별 캐릭터 문제는 진단 문서에서 관리한다.

컴파일된 재질 출력은 지원되는 저장 형식에서 일반 추출 경로가 자동으로 조사한다. 현재 추가된 범위는 Windows UE4.24/D3D11의 정적 금속성과 일부 원본 거칠기 입력이다. 게임 이름·고정 레지스터·파라미터 별칭으로 수식을 선택하지 않는다. 서로 다른 후보 셰이더의 출력·처리 단계 일치, 인스턴스의 정적 변형, UV와 실행 중 입력을 확인하고 적용 근거를 material-settings-audit.json에 남긴다. 원본 재질 입력과 최종 피부 프로파일 보정을 구분한다. 상세 범위는 docs/SOURCE_MATERIAL_COMPILED.md를 따른다.

뷰어는 최고 품질의 사용 가능한 cooked 메시·텍스처와 외형 표현의 복원을 기본으로 한다. 게임의 LOD 전환·거리 페이드·스트리밍용 숨김 등 표시/성능용 처리를 그대로 이식하지 않는다. 외형에 필요한 헤어 알파·피부 셰이딩을 최적화 처리로 오인해 삭제하지 않는다. 뷰어 자체의 성능은 캐시·리소스 공유·비동기 로딩 등으로 관리한다.

피부·헤어는 docs/SOURCE_SURFACES.md의 공통 변환 범위를 따른다. 피부 프로파일과 실제 영역 마스크가 확인된 경우에만 확산 근사를 적용한다. 헤어는 부모 코드로 정적 스위치를 덮어쓰지 말고 원본 인스턴스의 베이스/커버리지 패스를 구분해 알파 코어를 검증한다. 정상적인 헤어 알파와 시선 반응을 보존하고 검증된 거리 페이드만 제외한다. 시간 기반 커버리지를 컷오프로 대체한 부분, 반사 방향 및 피부 확산의 근사는 원본 재현과 구분해 기록한다. 파일 이름이나 캐릭터별 예외로 처리하지 않는다.

### 원본 텍스처 연결

Unity 재질은 `docs/UNITY_MATERIALS.md`를 따른다. 일반 엔진 어댑터와 전용 컨테이너 로더가 동일한 원본 재질 스키마를 생성한다. Standard/URP Lit의 알려진 채널 규칙과 전용 셰이더의 미해석 입력을 분리한다. 같은 이름의 `_Metallic` 값만으로 전용 셰이더를 표준 PBR로 판정하지 않는다. 지원되는 컴파일 형식에서는 원본 텍스처·상수 바인딩과 재질 키워드를 대조하고 관련 변형 전체의 입력식 일치를 확인한다. 미해석 변형을 버리고 다수의 식을 고르지 않는다. 원본 영역 팔레트와 피부 ID 마스크를 쓰더라도 조명 반응은 뷰어 근사이며, 피부 산란·헤어 전용 모델·장면 전체를 복원했다고 보고하지 않는다.

Unreal 일반 가져오기는 메시의 재질 슬롯 → 재질 인스턴스 → 부모 재질 → 유효 텍스처 파라미터 참조를 따른다. 자식 재정의와 명시적 null을 보존하고, 전역 파라미터와 레이어 파라미터를 섞지 않는다. 텍스처 파일명이 비슷하다는 이유로 재질을 선택하지 않는다. 공통 파라미터 별칭은 tools/material-textures.mjs에서 관리하며 특정 게임·캐릭터·텍스처 경로를 넣지 않는다.

기본 색상·노멀·발광과 원본 입력 그래프로 확인한 packed mask 채널을 연결한다. source-material.mjs는 남아 있는 입력·표현식·파라미터를 공통 연산으로 해석하고, material-bake.mjs는 확인된 스칼라 출력을 glTF 거칠기 G·금속성 B 채널 또는 투명도로 변환한다. 그래프의 Constant는 UseConstant=true일 때만 입력값으로 사용한다. 중간 노드가 없으면 저장된 예비 Constant나 파라미터 이름만으로 수식을 복원했다고 간주하지 않는다. Roughness_power 같은 지수를 거칠기 자체로 사용하지 않는다.

원본 그래프 근거와 파라미터 별칭을 이용한 근사 적용은 감사 파일에서 분리한다. 후자는 원본 수치는 읽었어도 원래 셰이더 수식과 같다는 뜻이 아니다. RGB 색상 파라미터의 A 값을 투명도로 재사용하지 않는다. 원본의 BLEND/MASK 플래그만으로 색상 텍스처 알파를 투명도라고 단정하지 않는다. 투명도 함수가 해석되지 않으면 모드 전환을 보류하고 현재 표시를 유지한다. 양면 표시 등 독립적인 원본 상태는 적용할 수 있다.

원본의 discard 조건을 정적으로 해석한 컷아웃과, 실행 중 선택이 미확인인 알파 후보 비교는 구분한다. 후자는 모든 관련 셰이더가 양쪽 출력에 합의했을 때만 두 후보를 보존하고, 기본 표시는 유지한다. 뷰어에서 후보를 선택했다고 원본 런타임 설정이 복원된 것으로 보고하지 않는다.

저장된 MatCap 2D 텍스처의 존재만으로 원본 반사 효과를 켜지 않는다. 원본 배열 샘플링·부위 인덱스·마스크의 근거가 있는 경우에만 선택 가능한 2D 반사 근사를 만들며 기본값은 꺼짐이다. 원본 텍스처 ID, 색상·강도·블렌드·스크롤 입력과 미복원 런타임 배열/레이어 매핑을 함께 보존한다. 미사용 슬롯이나 sentinel 인덱스를 임의의 실제 배열 인덱스로 바꾸지 않는다. source-2D 근사는 원본 전용 셰이더·후처리 복원과 다르다. 공통 처리 계약과 검사 명령은 docs/UNITY_MATERIALS.md 및 HARNESS.md를 확인한다.

스트리밍 메타데이터로 UV 채널이 확인돼도 좌표 변환 전체가 확인된 것은 아니다. uvTransformVerified와 원본 연결·미해석 지점을 material-settings-audit.json에서 확인한다. 해석된 한 채널이 있는 마스크도 나머지 채널이 모두 해결된 것으로 처리하지 않는다. 전용 셰이더와 조명·후처리는 별도 단계이며, 현재 구현은 모든 게임의 재질을 완전히 재현하지 않는다.

색상 텍스처는 원본 sRGB 정보를 전달하고, 노멀맵은 데이터 색 공간과 좌표계를 맞춘다. 원본에서 제공하는 최고 가용 텍스처를 유지하며 업스케일을 원본 품질로 보고하지 않는다. 재질 상속 경로·파라미터·텍스처 ID·해상도·미확인 입력을 감사 파일에서 확인한다. 변환 코드 변경은 캐시 키에 포함하고, 기존 패키지를 새 변환 결과로 간주하지 않는다.

## 8. 결과 보고와 기록 분리

실제 설치본·버전/해시, 도구·어댑터 버전, 추출한 부품과 전체/선택/누락 모션 수, 품질 근거, 검사·화면 검토 결과, 미해결 항목, 산출물 경로를 보고한다.

환경별 경로·개인 설정·일회성 조사 결과는 별도 작업 기록이나 로컬 설정에 둔다. 이 공통 가이드에는 특정 사용자의 설치 경로·컴퓨터 사양·대화 이력을 추가하지 않는다.

공유 모션 연결은 부품별 관절·기준 포즈·inverse bind 행렬·스킨을 보존한다. 같은 이름과 호환되는 계층의 관절에 모션의 로컬 변환 트랙을 연결하며, 트랙이 없는 관절은 부품의 원래 포즈를 유지한다. 기준 포즈 차이만으로 거부하거나 몸체의 바인드 포즈로 덮어쓰지 않는다. 실제 사용하는 관절과 상위 관절의 계층, 정점 가중치·버퍼 범위는 검사하며 손상된 버퍼와 계층 불일치는 오류로 처리한다. 가중치를 읽을 수 없으면 전체 관절 계층을 검사한다. 관절 이름이나 특정 캐릭터 ID를 예외로 두지 않는다. 조립 보고서의 poseMode·preservedSkinJoints·restPoseDifferences·vertexInfluencesVerified를 확인한다. 표시 성공은 원본 게임의 허용 조합 검증과 별개이며 originalPartOwnershipVerified는 근거 없이 true로 바꾸지 않는다.

정점 색상 주의: 언리얼의 COLOR_0는 셰이더용 마스크일 수 있다. 원본 BaseColor 곱셈이 검증되지 않으면 검은 정점 값을 피부색에 곱하지 않는다. 원본 속성은 보존하고 studioMaterialState.vertexColorPolicy=preserve-as-source-data로 표시한다. 일반 glTF의 정점 색상과 검증된 base-color-multiply 정책은 유지한다. 얼굴만 검고 반사가 남는 경우 금속성 외에 정점 색상을 분리 비교한다.
# 원본 형식 확장

대규모 캐릭터 외형 목록과 원본 선택은 `docs/character-appearance-inventory.md`를 따른다. 기본 외형 후보와 미확인 스킨 모델을 분리하고, 내부 이름 묶음을 공식 소유 관계로 확정하지 않는다.

변형·보호된 원본의 읽기와 대규모 목록은 `docs/source-format-registry.md`를 따른다. 바이트 특징으로 복원 처리기를 고르고 독립 검증 후 기존 공통 조립 경로로 전달한다. 형식 복원을 모델 완성으로 판정하지 않는다.


외형의 식별 단위는 메시가 아니라 원본 구성이다. 동일 메시를 쓰는 서로 다른 원본 표 행/재질 덮어쓰기/부품 구성을 합치지 않는다. 공통 가져오기의 원본 구성 선택은 docs/character-appearance-inventory.md를 따른다. 연결이 확정되지 않은 필수 부품은 연결 해석 미완료로 가져오기를 차단한다. 원본 복원에서 수동 관절 선택을 요구하거나 수동 연결을 원본 연결로 인정하지 않는다. 표 후보 탐색·실제 참조 검증·최종 렌더 검증을 구분한다.

생략된 네이티브 연결 기본값은 tools/native-component-defaults.py의 제한된 x64 생성자 해석기로 회수한다. 데이터 기반 원본 참조·생성자 데이터 흐름·파일 해시가 근거이며 부품명으로 관절을 추정하지 않는다. 모호한 후보나 미지원 패턴은 차단을 유지한다. 실제 자동 연결 검증: harness/source-native-connections.mjs.

## Unity 교체 구성·포즈 검증

`docs/unity-quality-and-runtime-parts.md`를 따른다. 숨김 부품은 후보이며 실제 선택이 아니다. 직렬화된 선택값이 없으면 원본 설정·리소스 표의 직접 외래 키와 기본 플래그를 조사하고, 필요할 때 실행 코드 분석으로 확장한다. 숫자 인접성·이름만으로 원본 관계를 대체하지 않는다. 지원 스키마별 어댑터는 공통 구성 그래프를 출력하며 게임·캐릭터명 조건을 넣지 않는다. 리소스 설명자의 빈 스킨을 실제 모델에 복사하지 말고 기존 원본 슬롯의 메시·재질 ID·관절을 검증한다.

LOD 중복을 모두 켜서 완성으로 보이지 않게 한다. 원본 inverse bind와 프리팹 초기 TRS는 별개로 보존한다. 축소·보관 포즈와 떨어진 효과를 임의로 고치거나 삭제하지 않는다. 화면 맞춤은 카메라만 변경한다. 미해석 구성은 전체 외형 조립 실패이며 저장 불가다. 조립 검증은 원본 리소스 연결·실제 렌더러 집합·재질·스킨·표시 픽셀을 함께 확인한다. 파일 열기 또는 오류 없음만으로 통과시키지 않는다. 사례별 성공을 전체 게임 지원으로 확대하지 않는다.

## 0.1.44 관절 정체성 복원

`docs/identity-restoration.md`를 따른다. 원본 전체 관절 경로가 유일하면 잘못된 동명 관절 연결을 복원하고 정점의 실제 추종을 검사한다. 경로 중복·누락과 근거 없는 관절/가중치 순서 변경은 거부한다. 기존 반례의 기대값은 거부 또는 정확한 복원이며, 단위 검사는 실제 복원과 이동을 요구한다. Unity 구성 컴포넌트 탐색은 하위 객체까지 확장하고 선택 충돌은 미해결로 기록한다. 반복 메시 인스턴스·다단 Unreal 연결은 별도 미완료다. 캐시 정책은 이번 수정 범위가 아니다.

## 컴포넌트 인스턴스와 다단 연결

`docs/component-instance-assembly.md`를 따른다. 자산 경로와 instanceId를 구분하고, parentInstance와 순서 있는 원본 TRS/소켓 체인을 유지한다. 반복 자산의 OverrideMaterials는 인스턴스별로 적용한다. `npm run test:component-instances`와 `npm run test:native-instances`는 합성 입력의 의미/실행 검증이며 실제 게임 전체의 지원 판정이 아니다. 원본 허용 조합·미해석 동작은 별개다. 이전 절의 반복 메시·다단 연결 미완료 표시는 0.1.44 시점의 기록이며, 0.1.45의 지원 범위와 한계는 새 문서를 따른다.

## 원본 구성 선택 트리

게임 폴더 가져오기에서 분류 → 캐릭터 → 외형 코드 묶음 → 원본 이름/구성을 선택한 뒤 불러오기를 누른다. 코드 묶음이 없는 이름 구조에서는 기존 모델 선택을 유지한다. 전체 구성으로도 찾을 수 있다. 동명 원본은 컨테이너/식별자 표시로 구분하고 선택 경로에 마우스를 올리면 전체 원본 경로와 ID를 볼 수 있다. 전투/로비/숙소 여부를 추측하지 않으며 원본 구성은 각각 독립적으로 유지한다. 트리는 탐색 기능으로, 정상 조립이나 호환성 검증 완료 표시가 아니다.

## Unity 렌더러 조립 계약

원본 null 상세도 칸, 원본 비기하 렌더러 자리, 추가 재질 패스, 명시적 품질에 따른 자산 경로 범위는 docs/unity-renderer-contracts.md를 따른다. 동일 게임의 서로 다른 배치 구성은 각각 보존하고 선택한 구성의 참조만 조립한다.
# 모델 로딩 자원 보호 0.1.51

[docs/model-loading-safety.md](docs/model-loading-safety.md)를 따른다. 읽기 전 크기 검사와 지연 압축 해제, 이미지·모델 배열 사전 검사, 자원 소유권 해제를 유지한다. 원본을 자동 저해상도로 바꾸거나 일부 부품을 버려서 메모리 검사를 통과시키지 않는다. Unity 워커의 Windows 커널 한도와 뷰어의 추정 예산을 구분한다. 전체 모션 분할 조사와 C 공간 급증 원인 확정은 미완료다.

# Unity 질감 입력 0.1.52

[docs/unity-packed-material-inputs.md](docs/unity-packed-material-inputs.md)를 따른다. 원본 바인딩·keyword·Toggle 소유권·구체적 표면 패스를 기준으로 계산을 해석한다. 정적 뷰어 기본 변형과 원본 게임 runtime 상태를 구분한다. 단일 게임의 파일명/해시 예외로 채널을 붙이지 않는다. 헤어 반사·얼굴 조명·스타킹·눈 합성·원본 후처리까지 해결됐다고 설명하지 않는다. 과거 보고서의 ordinary worker shader unavailable은 당시 상태이며 새 수집 경로와 구분한다.

## 공통 재질 합성 0.1.53

[공통 합성 계약](docs/common-material-compositing.md)을 따른다. 엔진 어댑터의 원본 근거와 엔진 중립 뷰어 계약을 분리한다. 검증된 색 공간과 완전한 정적 RGBA가 있어야 unlit 출력으로 바꾼다. 합성 상태 복원과 RGB 셰이더·HDR 프레임버퍼 복원을 구분한다. 눈 가산광·얼굴·스타킹·헤어 반사 전체 재현은 미완료다. 원본 데이터가 없는 구형 저장 패키지는 새 증거가 필요하면 다시 추출한다.

## 공통 HDR 후처리 0.1.54

[common-postprocessing.md](docs/common-postprocessing.md)를 따른다. 선형 RGBA16F에서 재질 합성→선택 블룸→색 보정→최종 노출/톤 매핑/sRGB 순서다. 모든 프레임·진단은 같은 경로를 사용한다. 게임별 분기를 추가하지 않는다. 현재 설정은 전부 뷰어 설정이며 원본 후처리 자동 수집이 아니다. 후처리 예산 초과·HDR 미지원은 상태를 표시한 직접 출력으로 전환하고, 원본 모델·텍스처를 낮추지 않는다. 신규 경로의 HDR 수치 검증과 원본 게임 HDR/후처리 동등성을 구분한다.


## 원본 동적 재질·후처리 자료 0.1.55

새 재질 작업은 `docs/source-runtime-appearance.md`를 따른다. 원본 vertex/fragment 근거와 색 공간·UV 검증을 공통 DAG로 변환한다. 직접 반사와 diffuse tint를 원본 조명 전체 재현으로 표시하지 않는다. 원본 후처리 조사 버튼은 읽기 전용이며 active나 저장 값 존재만으로 자동 효과를 켜지 않는다.

## 작업 캐시 관리 0.1.56

`docs/import-cache.md`를 따른다. .cache 전체를 삭제하지 않는다. 등록 경로·설정·발견 키·저장 라이브러리와 모션 재연결용 원본 기록은 보존한다. 실제 운영 캐시 대신 임시 fixture에서 삭제를 검증한다. 메모리 한도 초과 거부를 전체 분할 추출 완료로 설명하지 않는다.

## 모션 메모리 분할·재예약 0.1.57

`docs/memory-scheduling.md`를 따른다. 전체 압축 원본×4 사전 거부 대신 워커 분할·재예약과 메모리 대기를 사용한다. Unity 모션은 CAB/클립 단위로 분리하고 실제 트랙은 선택 시 읽고 교체 시 해제한다. 커널 안전망·뷰어 형식 검사는 유지한다. 합성4000개 목록 검증과 실제 게임 클립 재생 성공을 구분한다.

### 모델 교체 메모리 계약 0.1.58

불러오기 작업 예산은 매번 새로 계산한다(최대 6GiB, 현재 여유 RAM에 따라 축소). 기존 모델 추정치를 새 작업에 중복 가산하지 않는다. 성공 시 이전 모델과 사용하지 않는 대체 자원, 압축 해제 임시 캐시를 정리한다. 원본 압축 패키지와 현재 모델은 저장·선택 재생을 위해 유지한다. 게임/캐릭터 이름 예외나 품질 저하로 우회하지 않는다. 자세한 검증과 한계는 docs/model-loading-safety.md.

### 원본 상태별 외형 0.1.59

겹침만 보고 부품을 삭제·축소하지 않는다. 직접 원본 상태 목록과 전체 메시 경로 대응이 있을 때만 상태별 표시 계약을 만든다. 함께 활성화하도록 명시된 부품은 함께 유지한다. 새 Unity 어댑터와 엔진 중립 뷰어 계약·한계·재현 방법은 docs/source-render-contexts.md를 따른다. 미리보기 기본 선택을 원본 런타임 상태로 표시하지 않는다.

### 모션 원본·압축·투명 대체층 0.1.60

모션 작업에서 원본 clip CAB의 불필요한 의존성 전체를 매번 읽지 않는다. 기본 원본 연결 조사와 전체 호환 조사를 구분하며, 원본 연결의 부분 범위를 모든 게임 모션의 완전성으로 표시하지 않는다. 압축 손상은 CRC/검증을 푸는 대신 생성 경로에서 수정한다. 미해석 투명층을 불투명한 흰색으로 대신 그리지 않되 원본 효과 미재현과 보존된 자산을 진단에 남긴다. docs/motion-source-recovery.md 참조.

### 0.1.61 외형 스타일
화면 상태명은 스타일 1·2로 표시하고 원본 ID/용어는 보존한다. 동일 원본 의존성과 완전한 루트 메시 테이블 대응으로 관련 상태를 찾는다. 이름만으로 상태 생성·모델 통합 금지. 별도 하위 부품 테이블을 몸체 정체성과 혼동하지 않는다. 검증: `tests/source-render-contexts.test.mjs`, `harness/style-context-discovery.mjs`, `harness/source-render-contexts.mjs`, `harness/packaged-render-contexts.mjs`. 세부 근거·한계: `docs/source-render-contexts.md`, `reports/style-contexts/`.

### 0.1.62 외형 발견과 의미 검증
원본 필드명과 무관한 참조 목록 발견 → 품질·외형·미해석 의미 분류 → 중립 상태 계약 검증 → 뷰어 적용 순서다. 목록만으로 배타 상태를 만들지 않는다. Dorm/Fight는 등록된 입력 해석기 하나이며 공통 경로를 우회하지 않는다. Unity 표준의 일정한 활성화 곡선 입력도 지원하되 시간 변화/미지원 채널/전체 활성화/품질 전환은 스타일로 오인하지 않는다. 검증 그룹과 조사 coverage를 분리한다. 세부 지원 범위 및 합성/실제 검증 구분: docs/source-render-contexts.md. `npm run test:appearance-discovery` 및 reports/appearance-discovery 참조.

### 0.1.63 스캔·로딩 성능
폴더 파일 I/O만 최대8개로 겹치고 기존 깊이 우선 순서로 지문·목록을 병합한다. 원본 구간은 정확한 경로/offset 집합으로 선택한다. 외부 모션 파일은 한 번만 파싱하고 본체 외형 sidecar를 모션 리그에 재적용하지 않는다. 조립 검사·최고 품질·메모리 보호·지연 모션은 유지한다. 단계별 성능 수치와 실제/합성 검증 구분은 docs/scan-loading-performance.md 및 reports/scan-loading-speed 참조.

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


## UI 작업 공간 (0.1.73)

- 상단 `게임 폴더 가져오기`에서 원본을 선택하고 외형을 고른 뒤 명시적으로 불러온다. 원본을 선택하기 전에는 빈 모델 선택칸을 표시하지 않는다. 검사·키·형식·캐시는 고급 설정에 유지한다.
- `모델 파일 열기`는 이미 준비한 패키지/모델, `저장 라이브러리`는 저장한 모델·모션을 여는 용도다.
- 왼쪽은 캐릭터·원본 스타일·모션·보기·부품이다. `부품 구성` 요약을 열면 기존 검사 기록을 전부 확인할 수 있다. 실패 기록은 자동으로 펼친다.
- 오른쪽 `화면·조명 / 포즈 / 모션` 탭으로 설정을 전환한다. 탭은 좌우 방향키와 Home/End를 지원한다. 관절을 선택하면 포즈 설정을 표시한다.
- 캔버스의 `집중 보기`는 양쪽 패널을 접고 `패널 복원`으로 되돌린다. `설정`은 오른쪽 패널을 접거나 펼친다. 좁은 창에서는 `더 보기`에 사용 가이드·검증 샘플·모델 파일 열기를 유지한다.
- 화면 개편의 제품 문맥은 PRODUCT.md, 시각 체계는 DESIGN.md, 동작 검증은 harness/workspace-ui.mjs를 따른다. 추출·원본 조립·자원 정책은 UI 개편으로 변경하지 않는다.


## 모션 조사 공통 타입 판별 (0.1.75)

Unreal 작업기는 v17-indexed-reads를 사용한다. 게임별 이름·경로 예외 없이 헤더의 전체 export 타입과 클래스 상속/매핑을 근거로 비모션 본문 읽기를 줄인다. 미확인·커스텀·혼합 패키지와 헤더 조사 실패는 정규 로더를 보존한다. IoStore는 정규 로더 뒤의 export별 판별을 사용한다. Unity 작업기와 6GiB 정책은 변경하지 않았다. 자세한 계약·한계·검사는 `docs/motion-export-selection.md`를 따른다. 속도와 누락 여부는 실제 신규 조사 결과로 판정하고 결과 캐시 속도로 대체하지 않는다.

모션 조사 중에는 파일 메타데이터 조회표를 범위 내에서만 재사용한다. 패치 우선순위와 같은 아카이브의 보조 파일 선택을 유지하고, 객체 본문을 누적 보관하지 않는다. `motion-file-index`와 `motion-export-selection` 로그를 함께 확인한다.


## 공통 원본 조회 계층 (0.1.76)

Unity v11과 Unreal v18이 `tools/native-worker/SourceLookup.cs`의 우선순위/후보 보존 정책을 공유한다. Unity는 변경 감지 가능한 catalog 스냅샷과 약한 참조의 CAB/입력 조회표를 작업 안에서 재사용한다. 원본 순서·독립 입력·모호성 오류·기존 캐시를 유지한다. `source-lookup-reuse` 로그와 `docs/shared-source-lookup.md`를 참조한다. 실제 성능과 트랙 보존은 별도 보고서로 판정한다.

통합 phase15: 조립 증거 정책은 `src/core/assembly-assessment.js`, 기존 판독 결과 정규화는 `tools/source-assembly-contract.mjs`다. 운영 패키지의 `source-assembly-assessment.json`과 manifest 요약, 공개 작업 상태와 뷰어 진단으로 전달한다. 새 요약의 형식·판정 모순은 후보 설치 전에 검사한다. 이는 긍정적 원본/출력 대응·전체 외형 수용·SavedLibrary 저장 관문까지 끝난 것이 아니다. 원본 null 슬롯을 읽기 실패로 단정하거나, 불명 항목을 출력 개수만으로 성공 처리하지 않는다. 다음 작업과 실제 검증 범위는 `reports/unified-import/phase15-production-source-evidence.json` 및 `docs/unified-import-plan.md`를 따른다. 기존 release EXE는 교체하지 않았다.
