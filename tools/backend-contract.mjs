export function assertBackendContract(id,expected,actual){
 if(!actual||actual.backend!==id||actual.version!==expected)throw Object.assign(Error('앱의 추출 스크립트와 실행된 추출기 버전이 맞지 않습니다. 진행 중인 작업이 끝나면 기존 앱을 닫고 최신 실행 파일로 다시 실행하세요.'),{code:'BACKEND_VERSION_MISMATCH'});
 return actual;
}
export function assertBackendOperation(actual,operation){
 const nativeMotions=operation==='motions'&&actual?.orchestratedOperations?.motions==='native-clips-v1'&&['motion-plan','motion-batch'].every(op=>actual.operations?.includes(op));
 if(actual?.operations&&!actual.operations.includes(operation)&&!nativeMotions)throw Object.assign(Error('실행된 판독기가 요청한 작업을 지원하지 않습니다: '+operation),{code:'BACKEND_OPERATION_NOT_SUPPORTED'});
}
