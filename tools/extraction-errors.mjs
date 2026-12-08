export function explainExtractionFailure(text) {
  if (/WinError 32|being used by another process/i.test(text)) return { code:'RUNTIME_FILE_LOCKED', message:'추출용 런타임 파일이 다른 작업에서 사용 중입니다. 새 앱과 추출기를 사용해 다시 실행하세요.' };
  if (/SOURCE_COMPONENTS|component.*incomplete|unresolved.*renderer|missing.*renderer/i.test(text)) return { code:'COMPONENT_BINDING_UNRESOLVED', message:'원본 부품 참조 중 연결되지 않은 메시가 있습니다. 누락된 상태로 패키지를 만들지 않았습니다.' };
  if (/no resolved mesh|no.*resolved.*mesh|PROXY_ONLY_GLTF/i.test(text)) return { code:'MESH_BINDING_UNRESOLVED', message:'액터의 실제 모델 메시 연결을 복원하지 못했습니다.' };
  if (/FileNotFoundError|ModuleNotFoundError|DllNotFoundException|could not load file or assembly/i.test(text)) return { code:'EXTRACTION_DEPENDENCY_MISSING', message:'원본 파일 또는 로컬 추출 도구·런타임을 찾지 못했습니다. 추출 로그의 파일 경로를 확인하세요.' };
  if (/clip.*not found|requested.*clip.*absent|missing.*clip/i.test(text)) return { code:'MOTION_BINDING_UNRESOLVED', message:'선택한 원본 모션을 찾거나 연결하지 못했습니다.' };
  return { code:'EXTRACTION_STAGE_FAILED', message:'추출·변환 단계에서 실패했습니다. 상세 로그를 보존했습니다.' };
}
