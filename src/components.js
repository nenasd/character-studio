export function displayComponents(manifest,candidate={}) {
  let panel = document.getElementById('component-audit');
  if (!panel) { panel=document.createElement('div'); panel.id='component-audit'; document.getElementById('status').after(panel); }
  panel.replaceChildren(); panel.hidden=manifest?.source?.engine==='fixture';
  if(panel.hidden) return;
  const audit=manifest?.componentAudit;
  const olderTopology=manifest?.source?.engine==='unity'&&manifest?.source?.game==='ZZZ'&&!manifest.extraction?.backend&&audit&&manifest.preparationPipeline?.unityTopology!==2;
  const heading=document.createElement('strong');
  heading.textContent=olderTopology?'이전 변환 버전 · 다시 추출 필요':!audit?'부품 구성 · 미검사':audit.status==='passed'?'부품 참조 검사 통과':audit.status==='failed'?'전체 외형 조립 실패':'부품 구성 · 확인 필요';
  panel.className=audit?.status==='passed'&&!olderTopology?'component-pass':'component-warning'; panel.dataset.status=olderTopology?'unverified':audit?.status??'unverified'; const details=document.createElement('details');details.open=audit?.status==='failed';const summary=document.createElement('summary');summary.append(heading);details.append(summary);panel.append(details);const content=document.createElement('div');content.className='audit-content';details.append(content);
  if(manifest?.hairAudit){const row=document.createElement('p');row.dataset.hairStatus=manifest.hairAudit.status;row.textContent='머리카락: '+manifest.hairAudit.message;content.append(row);}
  if(manifest?.faceAudit){const row=document.createElement('p');row.dataset.faceStatus=manifest.faceAudit.status;row.textContent='얼굴: '+manifest.faceAudit.message;content.append(row);}
  if(candidate.geometry?.status==='verified'){
    const row=document.createElement('p');row.dataset.geometryEvidence='verified';row.textContent=`변환 형상 검사 · 메시 ${candidate.geometry.meshes.length}개 · 삼각형 ${candidate.geometry.triangles.toLocaleString()}개 · 정점·인덱스·배치 행렬 확인. 원본 연결·스킨 변형의 검증과는 별개입니다.`;content.append(row);
  }
  const sourceAssembly=manifest?.extraction?.sourceAssembly;
  if(sourceAssembly?.modelRequested&&sourceAssembly.assembly){
    const evidence=document.createElement('p');evidence.dataset.sourceAssembly=sourceAssembly.assembly.diagnosticState;
    const labels={geometry:'형상',identity:'원본 연결',skeleton:'골격',parts:'부품',materials:'재질',textures:'텍스처'};
    const status={verified:'근거 확인','not-required':'면제 근거 확인',unknown:'근거 미확인',missing:'참조 누락',ambiguous:'연결 모호',failed:'검증 실패'};
    evidence.textContent='원본 조립 근거 · '+sourceAssembly.assembly.checks.map(c=>`${labels[c.id]??c.id}: ${status[c.state]??c.state}`).join(' · ');
    content.append(evidence);
    const limit=document.createElement('p');limit.className='muted';limit.textContent='내보내기 완료와 조립 근거 판정은 별개입니다. 미확인 항목은 누락 확정이나 면제 근거가 아니며, 원본 게임 외관 재현을 인증하지 않습니다.';content.append(limit);
  }
  const states={passed:'연결 확인',failed:'누락·연결 실패',unresolved:'연결 미확인'};
  for(const item of audit?.items??[]) {
    const row=document.createElement('p');
    const label={body:'몸체',hair:'머리카락','actor-assembly':'원본 액터 부품'}[item.role]??item.role;
    row.textContent=`${label}: ${states[item.status]??item.status}`;
    if(item.role==='actor-assembly')row.textContent+=` · ${(item.sourceAudit?.expected??[]).length}개 렌더러 대조`;
    if(item.role==='hair'&&item.headAttached)row.textContent+=' · 머리 관절 부착';
    content.append(row);
  }
  for(const issue of (audit?.issues??audit?.warnings??[]).slice(0,8)) { const row=document.createElement('p'); row.textContent=issue.message; content.append(row); }
  const note=document.createElement('p'); note.className='muted';
  note.textContent=audit?'선택·참조된 부품의 검사입니다. 게임의 원래 스타일·재질 일치를 보장하지 않습니다.':'이전 패키지에는 부품 대조 기록이 없습니다. 게임 폴더 가져오기에서 다시 추출하세요.'; content.append(note);
  const inventory=manifest?.motionInventory;
  if(inventory){const motions=document.createElement('p');motions.textContent=`원본 모션 ${inventory.exported} / ${inventory.available}개${inventory.truncated?' · 일부만 준비됨':' · 선택 직업·체형 전체'}`;content.append(motions);}
  const quality=manifest?.sourceQuality??manifest?.quality;
  const sourceMaterials=manifest?.sourceMaterials?.summary;
  if(sourceMaterials){const row=document.createElement('p');row.textContent=`원본 재질 ${sourceMaterials.sourceMatched}개 연결 · 표준 재질 ${sourceMaterials.standard}개 변환 · 애니풍 근사 ${sourceMaterials.toonApproximated}개${sourceMaterials.compiledPbr?` · 원본 표면 입력 ${sourceMaterials.compiledPbr}개 · 피부 영역 ${sourceMaterials.skinRegions??0}개${sourceMaterials.directionalHair?` · 헤어 반사 근사 ${sourceMaterials.directionalHair}개`:''}`:''}`;content.append(row);const limit=document.createElement('p');limit.className='muted';limit.textContent='원본 입력을 뷰어 표현으로 변환한 결과입니다. 원본 반사 배열·동적 투명도·후처리·장면 전체 재현은 추가 해석이 필요합니다.';content.append(limit);}
  if(quality){const row=document.createElement('p');const t=quality.textureSummary;row.textContent=t?`원본 텍스처 해상도 ${t.exactSourceDimensionMatches}/${t.exportedTextures}개 대조 · 원본 데이터 ${t.originalPayloadsPreserved??0}개 보존`:`품질 검사: ${quality.status??'확인 필요'}`;content.append(row);const limit=document.createElement('p');limit.className='muted';limit.textContent='선택 원본의 품질 검사입니다. 설치본의 다른 품질 등급·원본 셰이더 재현은 미확인입니다.';content.append(limit);}
}
