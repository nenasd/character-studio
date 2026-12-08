import {inspectCandidateGeometry} from './core/candidate-geometry.js';
import {assessCandidateAssembly} from './core/assembly-assessment.js';
import {modelFocusBounds} from './core/model-focus.js';
import {restoreSourceBindPose} from './core/source-bind-pose.js';
import * as THREE from 'three';
import {RigController} from './core/rig.js';
import {createAion2BodyPreview} from './core/aion2-body-preview.js';
import {createAion2AppearanceColors} from './core/aion2-appearance-colors.js';
import {applyTextureQuality} from './core/texture-quality.js';

// Prepare before releasing the installed model. Scene/UI commit stays with the application.
export function prepareModelCandidate({root,clips,manifest,appearanceState,maxAnisotropy,geometryResidencyAudit}) {
  geometryResidencyAudit?.watchCandidate(root);
  root.userData.studioTextureQuality=applyTextureQuality(root,maxAnisotropy);
  if(manifest?.initialPose==='source-bind')restoreSourceBindPose(root);
  if(manifest?.animations?.length){const ordered=manifest.animations.map(m=>clips.find(c=>c.name===m.name||c.name===m.clip)).filter(Boolean);clips=[...new Set([...ordered,...clips])];}
  // A bind-pose sphere becomes stale when a skin or animated prop moves.
  // This single-character viewer keeps animated meshes renderable instead of
  // incorrectly culling a visible weapon against its original bounds.
  root.traverse(node=>{if(node.isMesh&&(node.isSkinnedMesh||clips.length))node.frustumCulled=false;});
  root.updateMatrixWorld(true);
  const geometryEvidence=inspectCandidateGeometry(root);
  const candidateAssessment=assessCandidateAssembly(manifest?.extraction?.sourceAssembly,geometryEvidence);
  const box = modelFocusBounds(root), size = box.getSize(new THREE.Vector3()), max = Math.max(size.x, size.y, size.z);
  if(box.isEmpty()||!Number.isFinite(max)||max<=0)throw Error('표시할 수 있는 모델 형상이 없습니다.');
  // Prepare and validate the candidate before releasing the current model.
  // A failed joint/follower binding must not detach the working scene.
  // Normalize only the outer wrapper: preserve the original skeleton and clip units.
  const wrapper = new THREE.Group(); wrapper.add(root); if (max > 0) wrapper.scale.setScalar(2 / max);
  wrapper.userData.studioCandidateGeometry=geometryEvidence;
  wrapper.userData.studioCandidateAssessment=candidateAssessment;
  wrapper.userData.studioSourceSkinBindingEvidence=root.userData.studioSourceSkinBindingEvidence??null;
  wrapper.userData.studioVertexCorrespondence=root.userData.studioVertexCorrespondence??null;
  wrapper._studioResources=root._studioResources;wrapper._studioLoadBudget=root._studioLoadBudget;
  box.copy(modelFocusBounds(wrapper)); const center = box.getCenter(new THREE.Vector3()); wrapper.position.set(-center.x, -box.min.y, -center.z);
  const candidateController=new RigController(wrapper,clips);
  candidateController.bodyPreview=createAion2BodyPreview(candidateController,root.userData.studioBodyPreview);
  if(appearanceState?.body)candidateController.bodyPreview?.restore(appearanceState.body);
  else if(candidateController.bodyPreview?.preset)candidateController.evaluate(0);
  candidateController.appearanceColors=createAion2AppearanceColors(root);
  if(appearanceState?.colors)candidateController.appearanceColors?.restore(appearanceState.colors);
  return {wrapper,controller:candidateController,clips,geometryEvidence,candidateAssessment};
}
