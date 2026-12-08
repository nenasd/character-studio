# HIT2 추출 품질: 확인한 범위와 검사 방법

2026-10-28 갱신. 기본 HIT2 추출기에 아래 품질 검사를 연결했다. 설치된 게임의 cooked 데이터를 읽고 UModel glTF/PNG로 내보낸 뒤 앱용 패키지로 묶는다. 기본 메시 선택은 LOD0이고 PNG 재축소는 하지 않는다. 텍스처 선언 크기보다 작게 출력된 경우 실제 저장 mip를 추가 조사한다. 증거를 확보하지 못하면 `unknown/warning`이며 최고 품질 검증 성공으로 표시하지 않는다.

## 실행 도구와 소스 근거

사용 도구는 `extraction/tools/umodel_addi/umodel_64.exe` UModel build 1628이며 djhaled/UEViewer의 `release-addi` 배포 계열이다. 실행 바이너리를 직접 재빌드해 소스와 바이트 일치시킨 검증은 하지 않았다. 아래는 해당 배포 소스의 동작과 실제 출력의 교차 확인이다. 로컬 소스 사본은 `extraction/quality-source/`에 보관했다.

| 대상 | 확인한 구현 | 의미 |
| --- | --- | --- |
| skeletal mesh glTF | [ExportGLTF.cpp](https://github.com/djhaled/UEViewer/blob/release-addi/Exporters/ExportGLTF.cpp), `ExportSkeletalMeshGLTF`, 약 992–1027행 | 기본 `MaxLod=1`, `Lod=0`부터 내보낸다. `-lods`는 추가 LOD까지 내보내는 옵션이며 기본 품질을 높이는 옵션이 아니다. 추가 LOD 파일에는 `_LodN` 접미사가 붙는다. |
| PNG | [ExportTexture.cpp](https://github.com/djhaled/UEViewer/blob/release-addi/Exporters/ExportTexture.cpp), `ExportPNG_Worker`, `ExportTexture` | `TexData.Decompress(0)` 결과를 `TexData.Mips[0].USize/VSize` 크기로 PNG에 저장한다. 해당 경로에 이미지 축소 단계는 없다. |
| 원본 mip 선택 | [UnTexture3.cpp](https://github.com/djhaled/UEViewer/blob/release-addi/Unreal/UnrealMaterial/UnTexture3.cpp), `UTexture2D::GetTextureData`, 약 950–1041행 | 원본 mip index 0부터 순회한다. 제거된 bulk data, 외부 bulk 읽기 실패 등을 건너뛰므로 `TexData.Mips[0]`은 **읽기에 성공한 첫 mip**다. 원본 최고 mip를 항상 성공적으로 읽는다는 보장은 없다. |
| cooked Texture2D 크기 | [UnTexture4.cpp](https://github.com/djhaled/UEViewer/blob/release-addi/Unreal/UnrealMaterial/UnTexture4.cpp), `FTexturePlatformData` | 플랫폼 텍스처의 SizeX/SizeY와 Mips를 역직렬화한다. 원본 덤프 SizeX/SizeY와 출력 PNG 크기를 비교할 수 있다. |

LOD0은 로더가 얻은 cooked 메시의 첫 LOD라는 뜻이다. 게임 제작용 원본 DCC 파일이나 설치 빌드에 없는 고해상도 메시를 복원했다는 뜻은 아니다. 가상 텍스처/별도 플랫폼 데이터/모든 특수 형식을 전수 검증하지 않았다.

## 최초 HF / Staff / 001 표본 비교

검사 job: `local-assets/jobs/hit2-3c2da7e9-931a-4c75-96fc-4b0ac18d4dde`.

- 원본 `/X/Content/Art/Character/PC/HF/Class/Staff/001/TEX/PC_HF_Class_Staff_001_D.uasset`를 UModel `-dump`로 읽었다. `ClassName: Texture2D`, `SizeX=2048`, `SizeY=2048`, `ImportedSize={X=2048,Y=2048}`, `Format=PF_DXT1`이다.
- 실제 export PNG와 prepared 패키지의 동일 PNG가 모두 **2048×2048**이다. 두 파일의 SHA-256도 같다. 이 텍스처는 관찰한 cooked 원본 크기를 보존했다.
- 덤프의 `Source.SizeX/SizeY/NumMips`는 0이다. 제작용 SourceArt 해상도나 원래 DCC 텍스처 크기는 증명하지 못한다.
- 본체/헤어 기본 glTF의 .bin이 prepared의 `mesh-0.bin`/`mesh-1.bin`에 SHA-256 일치로 보존됐다. 검사 과정에서 재메시/단순화한 흔적은 없다.
- prepared에서 실제 참조하는 Eye, Body diffuse, Face diffuse, Hair alpha PNG 4개는 모두 2048×2048이고 원래 export PNG와 바이트가 같다. 이 중 원본 Texture2D 상한 덤프를 확인한 것은 Body diffuse 1개다. 따라서 전체 품질 결과는 **warning**, `highestAvailableQualityVerified=false`다.

원본 증거: `reports/extraction/quality-texture-dump.json`. 검사 입력 설명: `reports/extraction/quality-source-observations.json`. 실제 결과: `reports/extraction/quality-hf-staff001.json`.

## 자동 검사 helper

`tools/audit-hit2-quality.py`는 prepared/export 폴더를 읽고 JSON 보고서만 쓴다. 추출기/준비기를 변경하지 않는다.

```powershell
py -3 tools/audit-hit2-quality.py --input <job>/prepared --exports <job>/exports --report <job>/quality-report.json --source-observations reports/extraction/quality-source-observations.json
```

`--source-observations`를 생략하면 `<exports>/quality-source-observations.json`을 찾는다. 없으면 최고 mip 검증은 unknown이다. 입력 형식:

```json
{"textures":[{"name":"PC_HF_Class_Staff_001_D","sourceDump":"quality-texture-dump.json"}]}
```

`sourceDump`는 원본 UModel dump 텍스트 또는 `{ "output": "..." }` JSON이다. 상대 경로는 observations 파일 기준이다. 실제 원본 dump만 사용해야 한다. 자동 추출기는 `sourceAsset`와 `exportedPNG`도 기록해 같은 basename의 다른 경로를 구별한다. 경로 대응이 모호한 자산은 최고 품질 판정을 확대하면 안 된다. 선택적 `availableSize`는 임의로 넣는 설정값이 아니라 아래 저장 mip 검사 결과다.

- `failed` / exit 1: **실제로 저장된 최대 가용 mip**보다 작은 PNG, export 후 크기 변경, `_Lod1` 이상 선택, 원본 메시 버퍼 누락/변경, 파일 읽기 오류 등.
- `warning` / exit 0: 원본 최대 해상도 증거 없음, 선언 크기와 출력 차이를 설명할 저장 mip 증거 없음, 상위 mip가 원본에서 이미 제거됨, 원본 glTF 계보 없음, 바이트 변경 등. 성공한 추출과 최고 품질 검증 성공은 구별한다.
- `passed`: 검사 대상 모두에 필요한 원본 근거가 있고 위 문제/경고가 없는 경우만. 범위는 보고서에 명시한 기하/이미지 보존이며 원본 게임 렌더링 인증이 아니다.

## 기본 자동 정책과 실제 저장 mip 증거

`tools/extract-hit2-entry.cjs`는 기본적으로 전체 선택 모션을 내보내며 `--max-motions` 생략은 `all`이다. 본체·원본 참조 헤어·PSA/glTF 변환 후 다음을 수행한다.

1. export된 PNG를 모두 `prepared/source-assets/textures/`에 바이트 그대로 복사한다. 현재 뷰어가 아직 쓰지 않는 노멀·마스크·헤어 채널도 패키지에 남는다.
2. 선택된 PNG 경로에 대응하는 Texture2D를 최대 128개까지 `-dump`로 읽는다. 초과 또는 불명확한 원본은 미확인이다.
3. 선언 SizeX/SizeY보다 출력이 작은 텍스처만 `-save`로 원본 uasset/uexp/ubulk를 job의 `raw-source/`에 보존한다. 게임 원본 PAK는 변경하지 않는다.
4. `tools/inspect-hit2-texture-mip.py`가 UE4.25의 고유한 platform PixelFormat 문자열 헤더, FirstMip, mip count, cooked 여부, bulk flags/ElementCount/disk size, 첫 저장 mip의 크기와 payload 존재를 교차 확인한다. BC/DXT 또는 BGRA의 예상 payload 크기가 일치해야 증거로 채택한다. 지원하지 않거나 모호한 레코드는 unknown이다.
5. 품질 gate가 실행된다. 실패하면 charpack을 공개하지 않는다. 경고라면 보고서를 포함해 패키징한다.

HF Staff 신규 검증에서 실제 확인한 차이:

| 텍스처 | 선언 크기 | FirstMip | 실제 첫 저장 mip / PNG | 판정 |
| --- | --- | --- | --- | --- |
| SkinNormal_TEX | 1024² | 1 | 512² / 512², PF_BC5, bulk 262144 bytes | 최대 저장 mip 일치, 상위 mip 제거 경고 |
| skin_n | 1024² | 1 | 512² / 512², PF_BC5, bulk 262144 bytes | 최대 저장 mip 일치, 상위 mip 제거 경고 |
| T_Hair_Flow | 1024² | 4 | 64² / 64², PF_B8G8R8A8, inline 16384 bytes | 최대 저장 mip 일치, 상위 mip 제거 경고 |

즉 선언 크기 1024만 보고 PNG를 1024로 확대하지 않는다. 더 높은 mip의 payload는 이 cooked 레코드에 없다. 나머지 PNG들은 선언 크기와 출력 크기가 일치했다. 관찰한 설치 파일에 없는 원본 해상도를 복원할 수 있다는 의미는 아니다. 세 항목의 최초 저장 mip 근거는 `reports/extraction/hfstaff-stored-mips.json`, 전체 대조는 `reports/extraction/hfstaff-integrated-quality.json`이다.

최종 패키지의 `manifest.quality`, `manifest.pipeline`, `quality-report.json`, `quality-source-evidence/`와 selection/extraction 보고서에서 정책·결과를 볼 수 있다. 원본 uasset/uexp/ubulk는 불일치 텍스처의 증거용으로만 job에 선택 보존하며 charpack에 포함하지 않는다. 모든 제작용 원본·압축 형식·재질 메타를 보존하는 완전 아카이브는 아니다.

실제 최종 통합 실행:

```powershell
node tools/extract-hit2-entry.cjs --entry hit2:HF:class:Staff:001 --output local-assets/quality-validation/HF-Staff-001-highest.charpack --job-dir local-assets/jobs/hit2-quality-hfstaff-final-20261028
```

결과는 본체+원본 헤어 2메시, 원본 모션 64개, PNG 32개다. 32개 모두 관찰한 최대 가용 mip 크기와 일치하고 export 파일과 charpack 보존 파일의 SHA-256이 같다. 원본 자체의 상위 mip 제거 3건을 경고로 남겨 `allExportedTextureTopDimensionsVerified=true`, `highestAvailableQualityVerified=false`, `status=ready-with-warnings`이다. 패키지는 67,246,860 bytes이며 구조·ZIP 내부 보존까지 확인했다. 최종 요약은 `reports/extraction/quality-integrated-hfstaff-summary.json`이다. 화면 품질과 원본 게임 셰이더의 동등성 검증은 이 결과에 포함하지 않는다.

게이트 회귀 검증은 선언 크기 차이만 존재하면 warning, 입증된 가용 크기 미달이면 failed, 원본에서 제거된 상위 mip 경고, 선언/출력 일치, 기하 버퍼 변경 차단의 5개를 통과했다. `reports/extraction/quality-gate-regression.json`에 기록했다.

## 렌더링 한계

머리카락 색/알파, 눈 각막 등은 앱 재질로 근사한다. Unreal 원본 material shader graph, 전체 텍스처 채널 결합, 조명/후처리, 원본 물리 시뮬레이션이 그대로 복원된 상태가 아니다. PNG 크기와 LOD0를 보존해도 원본 게임의 최고 그래픽 설정과 같은 화면이라고 주장할 수 없다. 현재 보고서는 파일 보존 품질과 이 렌더링 차이를 별도로 기록한다.
