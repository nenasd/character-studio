// AION2 wardrobe combination rules (code provider, docs/wardrobe-design.md section 3).
// 1. Base-body section hiding: the import pipeline's own rule (tools/aion2-body-preview.mjs), called with the same
//    inputs the table-link import gives it. Player roots (LF/DF female, LM/DM male) hide the Body section for any parts:
//    the native main-mesh routine has no costume or gender branch (female observed, male same path but unobserved).
// 2. Body sliders: the body customization runs on the base body's skeleton (PcResourceTable CustomizeAnimClass
//    ABP_PC_GF_BodyCustomize on GF_RootMesh) and every part shares that skeleton, so the slider marker follows the base,
//    not the parts. The executable guard (formulas verified for one patch) is the same as in the import pipeline.
import { prepareAion2BodyPreview, checkAion2BodyFormulaGuard } from '../../aion2-body-preview.mjs';

const PRESET_TABLE = 'AION2/Content/UnrealData/PcResourceTable.uasset';
const FEMALE_ROOT = '/Game/Character/Player/GF/GF_RootMesh.GF_RootMesh';
const FEMALE_BODY_CUSTOMIZE = '/Game/Character/Player/GF/ABP_PC_GF_BodyCustomize';

// Body-slider profile for a base, or null: the female root whose preset rows name the female body customization class.
export function bodyProfileFor(catalog, baseMesh) {
  const base = (catalog.bases ?? []).find(b => b.mesh === baseMesh);
  const anim = base?.extras?.customizeAnimClass ?? '';
  return baseMesh === FEMALE_ROOT && base?.gender === 'female' && anim.startsWith(FEMALE_BODY_CUSTOMIZE + '.') ? 'aion2-kr-female' : null;
}

export async function beforeMerge(doc, { catalog, report, base, parts, gameRoot, bodyPreset }) {
  const result = { rootSection: 'kept', bodyPreview: null };
  const preset = catalog.presets.find(p => p.id === String(report.selection).split(',')[0]);
  let preview = null;
  if (preset) {
    const request = { version: 'GAME_Aion2', root: gameRoot, composition: { reference: 'tablelink:wardrobe', table: PRESET_TABLE, row: preset.row } };
    preview = prepareAion2BodyPreview(doc, request, { source: base.mesh, parts: parts.map(p => ({ source: p.mesh })), materialSlots: base.materialSlots });
  }
  if (preview) { result.rootSection = 'hidden'; result.sourceSectionVisibility = preview; }
  else result.reason = preset ? 'not-the-observed-default-assembly' : 'no-preset-in-selection';
  const profile = preview?.profile ?? bodyProfileFor(catalog, base.mesh);
  if (bodyPreset && profile !== bodyPreset.profile) throw Error('기본 몸이 선택한 체형 프리셋을 지원하지 않습니다.');
  if (profile) {
    const formulaGuard = gameRoot ? await checkAion2BodyFormulaGuard(gameRoot) : { status: 'unverified', reason: 'game root not given' };
    if (preview) preview.formulaGuard = formulaGuard;
    if (bodyPreset && formulaGuard.status !== 'verified') throw Error('현재 게임 버전에서 체형 프리셋 계산을 확인하지 못했습니다. 기본 체형으로 조립할 수 있습니다.');
    const applied = bodyPreset ? { preset: bodyPreset.row } : {};
    (doc.scenes[doc.scene ?? 0].extras ??= {}).studioBodyPreview = { profile, formulaGuard, ...applied, ...(bodyPreset ? { presetValues: bodyPreset.values } : {}) };
    result.bodyPreview = { profile, formulaGuard, ...applied, basis: preview?.profile ? 'default-assembly' : 'base-body-customize-class' };
  }
  return result;
}
