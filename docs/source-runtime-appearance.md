# 원본 동적 재질과 후처리 자료

0.1.55는 원본 셰이더의 검증 가능한 일부 동적 수식을 공통 데이터 계약으로 전달한다. 게임명·캐릭터명·파일명별 분기를 사용하지 않는다. 현재 원본 해석기는 Unity D3D11 바이트코드에 대응하며, 뷰어 실행기는 엔진 중립이다. 다른 엔진과 모든 사용자 셰이더의 해석을 보장하지 않는다.

## 동적 재질

픽셀 수식만 추정하지 않고 같은 패스의 원본 vertex attribute→varying 흐름을 대조한다. UV, 법선, 접선, 시선 방향, 정적 material keyword와 원본 sampler/색 공간이 확인되어야 변환한다. 선택된 변형의 계약이나 수식이 다르면 적용하지 않는다. 원본 텍스처의 RGB와 alpha 용도는 별도 기록한다.

- diffuse view tint: 원본 albedo × (1-metallic) 경계의 시선 의존 색상 배율을 diffuse에만 적용한다. 금속 F0는 유지한다.
- direct lobe: 원본의 시선 의존 텍스처 좌표·반사 수식을 복원하고 뷰어의 직접 광원과 합성한다. 원본 환경광·게임 조명 전체의 동등성은 아니다.
- 원본 null normal과 shader의 bump 기본값 및 해당 unpack 수식이 모두 입증될 때만 평탄 법선 의미를 사용한다. 모르는 normal이나 런타임 uniform을 0으로 채우지 않는다.

프로그램은 실행 코드가 아닌 최대 512노드·4sampler·UV0~3의 검증된 데이터 DAG다. 원본 shader text를 GLSL로 삽입하지 않는다. 추가 UV는 별도 원본 control-point/triangle sidecar로 전달하고, 모든 FBX 위치·UV0·삼각형 순서를 대조한 뒤 부여한다. 기존 재질 그룹은 유지한다. 원본 binary와 확장 UV 각각 128MiB 한도를 둔다. 전체 UV를 FBX diffuse semantic으로 강제하는 방법은 재질 그룹 손상을 일으켜 사용하지 않는다.

새 증거가 필요하므로 이전 패키지에 동적 표현을 추가하려면 게임 폴더 가져오기에서 모델을 다시 추출한다. 기존 패키지는 이전 표현으로 계속 열린다.

## 원본 후처리 자료 조사

Unity 원본에서 추출한 모델을 연 뒤 오른쪽 후처리 영역의 **원본 후처리 자료 조사**를 사용한다. 원본 폴더/목록이 연결되어 있어야 한다. 저장된 오프라인 모델에 최초 추출 당시 자료가 있으면 그 요약은 계속 표시한다.

기존 작업 큐·원본 ID 검증·취소·메모리 제한을 사용하며 모델 교체 후 도착한 결과를 적용하지 않는다. 메타데이터 전용 연산은 mesh·texture·animation을 읽지 않고 Volume→profile→effect와 script 참조에 필요한 CAB만 단계적으로 요청한다. 최대 8회·64 CAB, 트리 깊이48·배열10000·객체1MiB·전체 자료8MiB 한도다. PPtr ID는 64bit 문자열로 보존한다.

현재는 **읽기 전용 원본 자료 수집**이다. 전체 장면의 Volume 혼합, camera layer, 애니메이션 및 게임 코드의 실행 상태를 복원하지 않으므로 뷰어 블룸·노출 등을 자동 변경하지 않는다. active=true와 intensity=0은 모순이 아니다. 해당 시점의 실제 효과 강도를 확인하지 못한 프로필을 켜지 않는다. Unreal 원본 후처리 수집은 아직 구현하지 않았다.

검증 사례에서 카메라2개·Volume1개·profile1개·effect4개를 필요한 원본 파일3개로 읽었다. RadialBlur/MotionBlur/ChromaticAberration/ComicRadialLine의 저장 강도는 모두0이었다. 이는 캐릭터 자체의 후처리 기본값이나 컷신 재생 성공을 의미하지 않는다.

## 남은 경계

얼굴 셰이더의 `_ShadowThresholdLightDirection`처럼 직렬화 material에 없는 런타임 입력은 추정해 넣지 않는다. 얼굴 그림자, 원본 Ramp/환경광/씬·컷신의 전체 재현은 미완료다. GF2 검증은 공통 수식 발견 사례이며 다른 게임 전체의 지원 인증으로 확대하지 않는다. 보고서는 `reports/appearance-features/REPORT.md`를 따른다.
