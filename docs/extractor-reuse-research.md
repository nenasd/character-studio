# 범용 게임 캐릭터 추출기 재사용 조사

조사일: 2026-10-28. 공식 저장소와 프로젝트 문서를 기준으로 한 도입 검토다. 이번 조사에서 신규 추출기를 설치하거나 새 게임으로 실행 검증하지 않았다. 저장소의 지원 설명은 로컬 호환성 검증과 구분한다.

## 결론

재사용할 기반은 충분하다. 여러 게임의 모델을 추출하고 보는 완성 앱도 존재한다. 다만 조사한 후보 중 임의 설치 폴더에서 캐릭터·장비·머리카락·스킨·모든 원본 모션을 자동 조립하고 관절 편집까지 동일하게 제공한다고 확인된 단일 도구는 없다. 엔진/형식별 기존 추출기를 공통 작업 계약 뒤에 연결하는 방식을 권장한다.

현재 로컬 프로젝트도 처음부터 모든 디코더를 작성한 것은 아니다. HIT2는 djhaled/UEViewer release-addi, ZZZ는 AnimeStudioUltimate v1.7.0을 재사용한다. 사용 버전과 실행 증거는 extraction/README.md 및 extraction/zzz/README.md에 있다.

## 후보 비교

| 프로젝트 | 공식 문서에서 확인한 역할 | 도입 판단 | 주 라이선스 표기 |
| --- | --- | --- | --- |
| [CUE4Parse](https://github.com/FabianFG/CUE4Parse) | UE4/UE5 아카이브·패키지 파서, UObject/Texture/Animation/Mesh 클래스, 별도 Conversion 프로젝트 | 언리얼 범용 백엔드 1순위. C# 작업 프로세스로 연결하는 안을 검증. 정확한 출력 형식·애니메이션 변환은 선택한 리비전에서 별도 시험 | Apache-2.0 |
| [FModel](https://github.com/4sval/FModel) | CUE4Parse 기반 UE4/UE5 탐색·미리보기·변환 앱 | 실제 게임 호환성, 사용자 설정, 에셋 탐색 흐름 참고. GUI 전체 교체보다 파서 직접 사용 우선 | GPL-3.0 |
| [UEViewer / UModel](https://github.com/gildor2/UEViewer) | Unreal 1–4 모델·애니메이션 뷰어/추출기 | 기존 HIT2 경로 유지. 새 게임에서 CUE4Parse와 비교할 대체 경로 | MIT |
| [AssetStudioMod](https://github.com/aelurum/AssetStudioMod) | 일반 Unity 탐색, 모델/Animator/AnimationClip FBX, CLI, Live2D 추출 | 일반 Unity 백엔드 1순위 후보. 모델·모션과 2D 확장에 활용. FBX SDK 의존성 확인 필요 | MIT |
| [AnimeStudio](https://github.com/Escartem/AnimeStudio) / [AnimeStudioUltimate](https://github.com/LegionInstaller/AnimeStudioUltimate) | 일반·커스텀 Unity 번들, GUI/CLI, 에셋/CAB 맵. Ultimate는 ZZZ ACL/표정 애니메이션 지원 설명 | 기존 ZZZ 경로 유지. 일반 Unity 도구로 교체하며 ZZZ 전용 대응을 잃지 않도록 분리 | MIT; FBX SDK/FMOD 등 별도 조건 |
| [AssetRipper](https://github.com/AssetRipper/AssetRipper) | Unity 파일 분석, 의존성/끊어진 참조 확인, Unity 형식으로 변환 | 누락 의존성 진단·프로젝트 복원 대안. 곧바로 뷰어용 애니메이션 GLB를 보장하는 도구로 취급하지 않음 | GPL-3.0; Premium 기능 구분 |
| [UnityPy](https://github.com/K0lb3/UnityPy) | Python Unity 파서, 객체/텍스처/타입트리, Mesh OBJ. Renderer export는 ALPHA로 표시 | 가벼운 색인·참조 조사 보조. OBJ는 뼈/모션을 보존하지 않으므로 캐릭터 모션 추출 주 경로로는 부적합 | MIT |
| [MeltyTool](https://github.com/MeltyPlayer/MeltyTool) | 여러 N64/GCN/3DS/PC 게임의 모델 뷰어·일괄 추출 CLI, 게임별 배치 스크립트, GLTF/FBX 출력 설명 | 여러 형식을 하나의 뷰어로 통합한 직접적인 구조 사례. 현재 타깃의 UE/Unity 추출기 대체로 선정하지 않음 | GPL-3.0 |
| [Noesis](https://richwhitehouse.com/noesis/nms/index.php?content=userman) | 여러 모델·애니메이션 형식 미리보기·변환, 플러그인, 일괄 처리 | 기능상 가까운 기존 앱. 코어가 공개 소스가 아니므로 복사할 기반으로 선정하지 않음. 외부 연동과 개별 플러그인 조건 별도 확인 | 자체 이용 조건 |
| [Game Extractor](https://github.com/wattostudios/GameExtractor) | 여러 게임의 아카이브 추출, 이미지 뷰어·변환 | 다른 엔진의 컨테이너를 여는 보조 후보. 아카이브 해제가 스킨/뼈/애니메이션 조립을 의미하지 않음 | GPL-2.0 및 구성요소별 조건 |
| [Snooper](https://github.com/FModel/Snooper) | CUE4Parse 기반 cooked UE 패키지 OpenGL 렌더러 | 원본 재질·액터/컴포넌트 표현 조사 후보. 현재 Three.js 뷰어에 직접 끼우는 작은 라이브러리는 아님 | GPL-3.0 |

라이선스 표는 저장소의 주 표기를 요약한다. 실제 가져올 파일, 네이티브 DLL, 재배포 산출물의 조건도 각각 확인해야 한다. 프로세스를 분리한다는 이유만으로 라이선스 판단을 생략하지 않는다.

## 참고한 구체 문서

- [CUE4Parse README](https://github.com/FabianFG/CUE4Parse/blob/master/README.md): UE4/UE5 파싱 클래스와 사용 예시.
- [AssetStudioMod CLI](https://github.com/aelurum/AssetStudioMod/blob/AssetStudioMod/AssetStudioCLI/ReadMe.md): Animator/FBX 애니메이션 옵션 및 Live2D 관련 선택지.
- [AssetStudioMod releases](https://github.com/aelurum/AssetStudioMod/releases): Animator CLI 모드, 애니메이션 옵션, Unity 6/일부 Tuanjie 지원과 미구현 기능.
- [AnimeStudio wiki](https://github.com/Escartem/AnimeStudio/wiki): 에셋/CAB 맵, ZZZ 특수 경우와 내보내기 안내. 문서의 지원 게임 수는 로컬 검증 게임 수가 아니다.
- [AssetRipper README](https://github.com/AssetRipper/AssetRipper/blob/master/README.md): 의존성·끊어진 참조 분석, Unity 형식 출력, 공개판/유료판 구분.
- [MeltyTool README](https://github.com/MeltyPlayer/MeltyTool/blob/main/README.md): 게임별 추출, 지원 형식 목록, 모든 모델/기능의 완전 재현을 보장하지 않는다는 범위 설명.
- [Noesis 개발자 문서](https://www.richwhitehouse.com/noesis/nms/index.php?content=readme): 모델/애니메이션 변환과 자체 이용 조건. 공개된 플러그인과 코어 자체의 공개 여부를 혼동하지 않는다.

RazTools/Studio는 보관 처리된 저장소다. 단순히 같은 AssetStudio 계열이라는 이유로 오래된 포크로 회귀하지 않는다. 신규 도입 시 리비전·라이선스·릴리스 해시를 고정하고 현재 검증된 경로를 비교 기준으로 남긴다.

## 권장 구현 순서 — 아직 구현하지 않은 부분

1. 공통 작업 계약을 정의한다: probe → index → resolve → export → validate → package. 백엔드 이름/버전, 엔진·게임 프로필, 소스 식별자와 출력 증거를 기록한다.
2. 기존 UModel/AnimeStudioUltimate 경로를 이 계약으로 감싼다. 기존 캐릭터 선택·모션 전체 색인·품질 검사·캐시를 유지한다.
3. CUE4Parse 작업 프로세스를 추가하고 새로운 언리얼 게임의 모델·스킨·모션을 실제 비교한다. 기존 UModel은 제거하지 않는다.
4. 일반 Unity 후보에 AssetStudioMod CLI를 시험한다. ZZZ와 같은 커스텀 파일은 해당 프로필로 보낸다. 실패 시 무조건 전체 폴더를 다른 추출기로 반복 처리하지 않는다.
5. AssetRipper/UnityPy는 실패 원인과 의존성 조사에 필요할 때만 사용한다. 다른 엔진은 해당 게임의 형식에 맞는 도구를 추가한다.

공통으로 직접 구현할 핵심은 캐릭터/외형 후보 정리, 원본 참조 기반 부품 조립, 모션 연결, 누락 검사, 앱 UI다. 아이템 등급·장비 호환·부착 소켓은 실제 원본 근거가 있을 때만 확정한다. 이 계층은 일반 파일 추출기만 도입해도 자동으로 해결되는 것은 아니다.

## 안정성과 AI 비용

기존 디코더의 재사용으로 개발량을 줄일 수 있지만 실제 안정성 향상은 동일 소스에 대한 비교 시험으로 확인한다. 추출기 버전과 원본 파일 지문, 의존성 그래프, 결과를 캐시한다. 통상적인 게임 로딩/추출은 결정적인 코드로 처리하고 AI는 처음 보는 형식·참조 실패를 분석할 때 사용한다. 매번 전체 설치 폴더나 에셋 덤프를 AI에 보내지 않는다.

채택 검증은 모델 표시 외에도 스킨 웨이트·바인드 포즈, 누락된 머리카락/장비, 모든 색인 모션 수, 여러 프레임의 유한 변환, 원본 텍스처 크기, 종료/취소/재시도, 출처 추적을 포함한다. 하나의 백엔드가 실패한 경우 기존 성공 캐시와 원본은 보존한다.

이번 조사만으로 새로운 게임의 지원을 선언하지 않는다. 주후후 커스텀 런타임 부착 문제는 보류 상태를 유지한다.
