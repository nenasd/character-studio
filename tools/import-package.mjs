import {sourceBlendMode} from './material-settings.mjs';

import {sourceAssemblyContract} from './source-assembly-contract.mjs';

import {streamCharacterPack} from './stream-character-pack.mjs';

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);

const {auditHair}=require('../desktop/hair-audit.cjs');
const {auditFace}=require('../desktop/face-audit.cjs');

// Common evidence audits, manifest construction and streaming package output.
export async function writeImportPackage({req,result,backend,prepared,model,motions,validation,job,emit,setPhase}) {
    const hairAudit = auditHair({ entry: { ...req.selection, ...(req.backend === 'cue4parse' && validation.bones ? { kind: 'SkeletalMesh' } : {}) }, components: result.rendererRefs ?? [], parts: result.parts ?? [], choice: req.hairChoice, sourceIdentity: req.selection?.id });
    const faceAudit=auditFace({entry:{...req.selection,...(req.backend==='cue4parse'&&validation.bones?{kind:'SkeletalMesh'}:{})},components:result.rendererRefs??[],parts:result.parts??[],choice:req.faceChoice,candidateCount:req.faceCandidateCount??0});
    await fs.writeFile(path.join(prepared, 'hair-audit.json'), JSON.stringify(hairAudit, null, 2));
    if (hairAudit.status === 'missing-source-reference') throw Object.assign(new Error(hairAudit.message + ' hair-audit.json을 확인하세요.'), { code: 'HAIR_SOURCE_MISSING' });
    const textureRows=[...(validation.materialBindings??[]),...(validation.parts??[]).flatMap(p=>p.materialBindings??[])].filter(r=>r.active);
    const textureSummary={materials:textureRows.length,boundChannels:textureRows.reduce((n,r)=>n+Object.values(r.channels).filter(c=>c.status==='bound').length,0),unresolvedInputs:textureRows.reduce((n,r)=>n+r.unresolved.length+Object.values(r.channels).filter(c=>c.status!=='bound').length,0)};
    // Translucent sources still drawn opaque: neither opacity, depth fade nor placeholder suppression applied.
    const opaqueTranslucent=textureRows.filter(r=>sourceBlendMode(r.materialState?.renderState).value==='BLEND_Translucent'&&r.materialState?.applied?.alphaMode?.value!=='BLEND'&&!r.materialState?.applied?.depthFade&&!(r.materialState?.issues??[]).some(i=>i.code==='unresolved-transparent-placeholder-not-rendered')).map(r=>r.slot);
    const materialSummary={materials:textureRows.length,translucentRenderedOpaque:opaqueTranslucent.length,appliedSettings:textureRows.reduce((n,r)=>n+Object.keys(r.materialState?.applied??{}).length,0),graphBakedMaterials:textureRows.filter(r=>r.materialState?.applied.metallicRoughness).length,metallicMapMaterials:textureRows.filter(r=>r.materialState?.applied.metallicRoughness?.metallic).length,roughnessMapMaterials:textureRows.filter(r=>r.materialState?.applied.metallicRoughness?.roughness).length,skinMaterials:textureRows.filter(r=>r.materialState?.applied.skin).length,hairMaterials:textureRows.filter(r=>r.materialState?.applied.hair).length};
    if(textureRows.length){
      await fs.writeFile(path.join(prepared,'material-textures-audit.json'),JSON.stringify({stage:'texture-references-and-material-settings',summary:textureSummary,materials:textureRows,scalarParametersApplied:materialSummary.appliedSettings>0,sourceShaderReproduced:false},null,2));
      await fs.writeFile(path.join(prepared,'material-settings-audit.json'),JSON.stringify({schemaVersion:1,summary:materialSummary,materials:textureRows.map(r=>({slot:r.slot,source:r.source,...r.materialState})),sourceShaderReproduced:false},null,2));
    }
    const sourceId = crypto.createHash('sha256').update(JSON.stringify([req.fingerprint, req.selection ?? req.object, req.backend])).digest('hex');
    const manifest = { version: 1, character: { id: sourceId, name: req.label }, source: { importJob:req.sourceJob, game: req.gameLabel, engine: backend.engine, synthetic: false, motionSearchModes:backend.motionSearchModes, provenance: `${req.backend} ${backend.version}; original source references; generic candidate extraction; assembly not verified` }, model,
      hairAudit,faceAudit,sourceAppearance:result.composition?{...result.composition,components:result.componentEvidence,connectionEvidence:result.nativeBindings??[],attachmentOverrides:req.parts??[]}:null,
      animations: motions.map((m, i) => ({ id: String(i), name: m.name, source:m.source, association:m.association, trackAudit:m.trackAudit?{file:'extraction-report.json',motion:i,transformTracks:m.trackAudit.transformTracks,unboundTransformPaths:m.trackAudit.unboundTransformPaths?.length,missingSelectedChannels:m.trackAudit.missingSelectedChannels?.length,missingMorphChannels:m.trackAudit.missingMorphChannels?.length}:undefined,channelCompletenessVerified:m.channelCompletenessVerified,file: backend.engine==='unity'||m.lazy?(m.file??model):model, clip: backend.engine==='unity'||m.lazy?(m.clip??i):i,lazy:m.lazy===true,duration:m.duration,trackCount:m.tracks,...(Array.isArray(m.companions)&&m.companions.length?{companions:m.companions.map(x=>({source:x.source,name:x.name,state:x.state,animatorPath:x.animatorPath})),companionBasis:m.companionBasis}:{}), category: 'other' })),
      extraction: { backend: req.backend, version: backend.version, sourceFingerprint: req.fingerprint, assemblyVerified: false, motionLimit: null, motionSearchMode:req.motionSearchMode??'full', motionsDeferred:req.includeMotions===false, motionSourceScope:result.motionScope??null,motionAssessment:result.motionAssessment??null, motionScope: req.animationScope ?? '', additiveUnsupported: result.additiveUnsupported ?? [], failures: result.failures ?? [], motionCompletenessVerified: false },
      componentAudit: { status: 'warning', warnings: [
        ...(result.motionAssessment?.runtimeControls==='unverified'||result.motionAssessment?.additiveComposition==='unverified'?[{code:'MOTION_RUNTIME_NOT_REPRODUCED',message:'선택 원본의 뼈·표정 채널을 연결했습니다. 게임 실행 중 제어와 가산 모션 조합은 미재현입니다.'}]:[]),
        ...(opaqueTranslucent.length?[{code:'TRANSLUCENT_SOURCE_RENDERED_OPAQUE',slots:[...new Set(opaqueTranslucent)],message:`원본이 반투명인데 투명도를 해석하지 못해 불투명으로 그린 재질 ${new Set(opaqueTranslucent).size}개: ${[...new Set(opaqueTranslucent)].slice(0,4).join(', ')}${new Set(opaqueTranslucent).size>4?' 외':''}. 해당 부위가 원본과 다르게 덮여 보일 수 있습니다.`}]:[]),
        ...(validation.unresolvedTransparentSurfaces?[{code:'UNRESOLVED_TRANSPARENT_SURFACES',message:`미해석 투명 재질 ${validation.unresolvedTransparentSurfaces}개는 흰색 불투명 재질로 대신 그리지 않습니다. 해당 층의 원본 효과는 미재현입니다.`}]:[]),
        { code: 'GENERIC_ASSEMBLY_UNVERIFIED', message: result.hierarchyRenderersConverted ? `원본 계층의 렌더러 ${result.rendererRefs.length}개를 변환했습니다. 외부 부품·게임 물리·재질 재현은 미검증입니다.` : '선택한 원본 모델입니다. 캐릭터 전체 부품·게임 물리·재질 재현은 미검증입니다.' },
        { code: 'MOTION_COMPLETENESS_UNVERIFIED', message: req.includeMotions===false?'빠른 외형 확인: 모션 탐색을 생략했습니다. 왼쪽의 현재 모델 모션 불러오기 버튼으로 별도 요청할 수 있습니다.':'모션 수 제한은 없습니다. 색인 분류·선택 범위 밖의 모션과 연결되지 않은 클립의 완전성은 미검증입니다.' },
        ...(textureRows.length?[{code:'SOURCE_TEXTURE_BINDINGS',message:`원본 텍스처 ${textureSummary.boundChannels}개 · 재질 설정 ${materialSummary.appliedSettings}건 · 금속성 맵 ${materialSummary.metallicMapMaterials}개 · 거칠기 맵 ${materialSummary.roughnessMapMaterials}개 · 피부 근사 ${materialSummary.skinMaterials}개 · 헤어 근사 ${materialSummary.hairMaterials}개. 원본 셰이더 전체 재현은 아닙니다.`}]:[]),
        ...(result.animatorLayers?.layers?[{code:'ANIMATOR_LAYER_COMPOSITION_UNSUPPORTED',message:`원본 Animator 컨트롤러에 기본 레이어 외 레이어 ${result.animatorLayers.layers}개(가산 ${result.animatorLayers.additive} · 덮어쓰기 ${result.animatorLayers.override}${result.animatorLayers.unknown?' · 미상 '+result.animatorLayers.unknown:''})가 있습니다. 뷰어는 레이어 합성(가중치·마스크·가산)을 재현하지 않아 해당 레이어 클립은 단독으로만 재생됩니다: ${result.animatorLayers.list.slice(0,6).map(l=>(l.layerName??('layer '+l.layer))+'('+(l.blending==='additive'?'가산':l.blending==='override'?'덮어쓰기':'미상')+')').join(', ')}${result.animatorLayers.list.length>6?' 외':''}.`}]:[]),
        ...(result.motionCompanions?.assigned?[{code:'SOURCE_MOTION_COMPANIONS',message:`원본 컨트롤러에서 같은 상태 경로를 가진 다른 Animator 클립(예: 몸·얼굴) ${result.motionCompanions.assigned}개 모션에 함께 재생 후보를 연결했습니다. 게임이 실제로 함께 재생하는지는 게임별 행동 데이터로만 확인됩니다.`}]:[]),
        ...(result.compatibleIndependentClips ? [{ code: 'COMPATIBLE_INDEPENDENT_MOTIONS', message: `경로가 호환되는 독립 모션 ${result.compatibleIndependentClips}개도 포함했습니다. 해당 캐릭터 전용 모션이라는 뜻은 아닙니다.` }] : []),
        ...(result.runtimePartSelections?.filter(s=>s.state==='resolved-defaults').map(s=>({code:'SOURCE_DEFAULT_PARTS',message:`원본 기본 의상 구성: 슬롯 ${s.recipe?.choices?.length??0}개 · 리소스 ${s.recipe?.choices?.reduce((n,c)=>n+(c.tokens?.length??0),0)??0}개 연결. 실행 중 사용자 변경값은 포함하지 않습니다.`}))??[]),
        ...(result.runtimePartSelections?.filter(s=>s.state==='resolved-defaults'&&s.selectionBasis==='original-table-with-name-prefix-inference').map(s=>({code:'SOURCE_PART_NAME_INFERRED',message:`원본 표 이름과 정확히 같은 부품이 없어 이름 앞부분 일치로 추정 연결했습니다(${[...(s.nameInference?.inferredGroups??[]).map(g=>g.token),...(s.nameInference?.tokensCoveredByLongerOriginalKeys??[])].join(', ')}). 원본 대조 규칙은 확인되지 않았습니다.`}))??[]),
        ...(result.runtimePartSelections?.some(s=>s.state==='unresolved')?[{code:'RUNTIME_PART_SELECTION_UNRESOLVED',message:'전체 외형 조립 실패: 원본에 교체 부품 목록이 있지만 적용할 선택값을 해석하지 못했습니다. 현재 표시되는 형상만으로 완성 캐릭터로 간주할 수 없습니다.'}]:[]),
        ...(result.emptyRendererSlots?.length?[{code:'SOURCE_EMPTY_RENDERER_SLOTS',message:`원본에서 메시·관절·모프·할당 재질·메시 경로가 없는 렌더러 자리 ${result.emptyRendererSlots.length}개는 그리지 않습니다. 계층과 원본 근거는 보존합니다.`}]:[]),
        ...(result.qualitySelections?.length?[{code:'SOURCE_QUALITY_SELECTION',message:`원본 품질 구성 ${result.qualitySelections.length}건을 대조해 같은 부위의 품질 메시가 겹치지 않게 선택했습니다. 거리별 전환은 사용하지 않습니다.`}]:[]),
        ...(result.hiddenMeshes ? [{ code: 'SOURCE_HIDDEN_PARTS', message: result.includedHiddenParts ? `원본 숨김 메시를 포함합니다. 낮은 품질의 중복 메시 ${result.hiddenMeshes}개 등은 품질 대조 결과에 따라 제외됩니다.` : `원본 숨김·품질 제외 메시 ${result.hiddenMeshes}개는 기본 표시에서 제외했습니다. 품질 중복 메시를 동시에 표시하지 않습니다.` }] : []),
        ...(validation.parts?.length ? [{ code: 'EXPLICIT_PART_ASSEMBLY', message: `선택한 별도 부품 ${validation.parts.length}개를 연결했습니다. 게임의 원래 외형 조합인지는 미검증입니다.` }] : []),
        ...((result.failures?.length ?? 0) ? [{ code: 'SOURCE_DECODE_FAILED', message: `원본 패키지·모션 ${result.failures.length}건을 해석하지 못했습니다. extraction-report.json을 확인하세요.` }] : []),
        ...((result.additiveUnsupported?.length ?? 0) ? [{ code: 'ADDITIVE_POSE_UNSUPPORTED', message: `기본 포즈 조합이 필요한 additive 모션 ${result.additiveUnsupported.length}건은 미지원 목록에 남겼습니다.` }] : []),
        ...(result.unloadedArchives ? [{ code: 'UNREAD_ARCHIVES', message: `원본 아카이브 ${result.unloadedArchives}개를 읽지 못했습니다. 키·파일 형식을 확인하세요.` }] : [])
      ], items: [] } };
    if(result.runtimePartSelections?.some(s=>s.state==='unresolved')){manifest.extraction.assemblyStatus='failed';manifest.componentAudit.status='failed';manifest.componentAudit.warnings.sort((a,b)=>Number(b.code==='RUNTIME_PART_SELECTION_UNRESOLVED')-Number(a.code==='RUNTIME_PART_SELECTION_UNRESOLVED'));}
    if(req.operation==='motions'&&manifest.animations.length&&manifest.animations.every(m=>m.lazy)){manifest.kind='deferred-motions';manifest.model='motion-list.json';await fs.writeFile(path.join(prepared,'motion-list.json'),JSON.stringify({format:'deferred-batches-v1'}));}
    if(req.backend==='assetstudiomod'){if(result.sourcePrefabPose)manifest.initialPose='source-prefab';else if(result.sourceAssemblyRoot?.promoted||result.sourcePathBindings?.length)manifest.initialPose='source-bind';}
    if(validation.unityMaterials){manifest.sourceMaterials={source:'unity-material-source.json',audit:'unity-material-audit.json',summary:validation.unityMaterials.audit.summary};manifest.componentAudit.warnings.push({code:'UNITY_SOURCE_MATERIALS',message:`Unity 원본 재질 ${validation.unityMaterials.audit.summary.sourceMatched}개 연결 · 표준 재질 ${validation.unityMaterials.audit.summary.standard}개 변환 · 애니풍 근사 ${validation.unityMaterials.audit.summary.toonApproximated}개. 전용 마스크·후처리·장면 전체 재현은 미지원입니다.`});}
    const sourceAssembly=sourceAssemblyContract({...result,validation},{operation:req.operation,selectionId:req.selection?.id??null});
    manifest.extraction.sourceAssembly={version:sourceAssembly.version,source:'source-assembly-assessment.json',
      modelRequested:sourceAssembly.modelRequested,assembly:sourceAssembly.assembly,
      completeAppearanceVerified:sourceAssembly.discovery?.completeAppearanceVerified??false};
    // This migrates source evidence, not the complete acceptance gate. An absent
    // proof is never promoted to verified; model/viewer/discovery scopes stay separate.
    await fs.writeFile(path.join(prepared,'source-assembly-assessment.json'),JSON.stringify(sourceAssembly));
    await fs.writeFile(path.join(prepared, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const report = { ...result, motions, validation,sourceAssembly:manifest.extraction.sourceAssembly, stage: 'exported', viewerVerified: false };
    await fs.writeFile(path.join(prepared, 'extraction-report.json'), JSON.stringify(report));
    setPhase('package');
    const packageFile = path.join(job, 'character.charpack'),pack=await streamCharacterPack(prepared,packageFile);
    await fs.writeFile(path.join(job, 'result.json'), JSON.stringify({ packageFile, manifest, sourceContext:req.sourceContext, sha256: pack.sha256, report }));
    emit({ status: 'completed', stage: 'exported', motions: motions.length, assemblyVerified: false,sourceAssemblyStatus:sourceAssembly.assembly?.status??'not-requested' });
}
