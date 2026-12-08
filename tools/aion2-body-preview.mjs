import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import path from 'node:path';

// The body formulas were recovered from this exact build (launcher index 128).
// Aion2.exe is packed on disk (.ncg0 raw 149 MB of 435 MB virtual), so the two
// function bodies cannot be fingerprinted statically; the whole executable is.
// Any other build disables the body sliders instead of showing a wrong body.
export const AION2_BODY_VERIFIED_EXECUTABLE = Object.freeze({
  launcherIndex: 128,
  sha256: '5003701789fc541e631b22657a07ed533860d95d5844f20631bac127e1d7d92f',
  functions: { upstream: '0x9E5A4E0', body: '0x9E5A9B0' }
});
const executableCandidates = root => [
  path.join(root, 'Aion2', 'Binaries', 'Win64', 'Aion2.exe'),
  path.join(root, 'Binaries', 'Win64', 'Aion2.exe')
];
const sha256File = file => new Promise((resolve, reject) => {
  const hash = createHash('sha256');
  createReadStream(file).on('error', reject).on('data', chunk => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
});

export async function checkAion2BodyFormulaGuard(root, { verified = AION2_BODY_VERIFIED_EXECUTABLE } = {}) {
  if (!root) return { status: 'unverified', reason: '게임 폴더 경로가 없습니다.' };
  for (const file of executableCandidates(root)) {
    try { await access(file); } catch { continue; }
    let sha256;
    try { sha256 = await sha256File(file); }
    catch (error) { return { status: 'unverified', reason: `실행 파일을 읽지 못했습니다: ${error.message}` }; }
    return sha256 === verified.sha256
      ? { status: 'verified', launcherIndex: verified.launcherIndex, executableSha256: sha256 }
      : { status: 'unverified', reason: '검증한 패치(런처 인덱스 128)와 실행 파일이 다릅니다.', executableSha256: sha256 };
  }
  return { status: 'unverified', reason: '게임 폴더에서 Aion2.exe를 찾지 못했습니다.' };
}

// Player root meshes (PcResourceTable LF/DF female, LM/DM male). Slot 0 M_Hide, slot 1 Body.
// The native main-mesh routine hides slot 1 per LOD without a gender or costume branch; five female player main meshes
// (default parts, underwear and three other costumes) all had it hidden. Male roots share the slot layout and the code
// path but were not observed. See reports/unified-import/aion2-body/patch128-root-visibility-predicate-20261114.md.
const playerRoots = Object.freeze({
  female: { rows: ['LF', 'DF'], mesh: '/Game/Character/Player/GF/GF_RootMesh.GF_RootMesh', body: '/Game/Character/Player/GF/Basebody/Materials/GF_BaseBody_Naked.GF_BaseBody_Naked', observed: true },
  male: { rows: ['LM', 'DM'], mesh: '/Game/Character/Player/GM/GM_RootMesh.GM_RootMesh', body: '/Game/Character/Player/GM/Basebody/Materials/MI_GM_BaseBody.MI_GM_BaseBody', observed: false }
});
const rootMesh = playerRoots.female.mesh;
const baseParts = ['GF_BaseBody', 'GF_BasePants', 'GF_BaseBoots']
  .map(name => `/Game/Character/Player/GF/Basebody/${name}.${name}`);

// Body material parameters written by GetBodyMaterialParamMap (BP_GF/GM_BodyMatParam). Slots whose material chain
// reaches the body master get a compiled normal program that keeps these as live runtime parameters.
// See reports/unified-import/aion2-body/customization-evidence-20261110.md (H4).
export const AION2_BODY_MATERIAL_PARAMETERS = Object.freeze(['NormalVein_Multipy', 'NormalArm_Intensity', 'NormalLeg_Intensity', 'NormalChest_NUMBER', 'NormalVelly_NUMBER', 'NormalVelly_Intensity']);
const bodyMaster = '/Game/Material/Chr/MM/Cstm/CMM_Body.CMM_Body';
export function aion2BodyNormalPrograms(request) {
  if (request?.version !== 'GAME_Aion2') return () => null;
  return slot => (slot?.parentChain ?? []).includes(bodyMaster) ? [...AION2_BODY_MATERIAL_PARAMETERS] : null;
}

// Root Body section hiding for a table-linked player composition (any parts). The female body sliders keep their
// narrower scope: only the observed default assembly (LF/DF root with the three default parts) gets a profile here.
export function prepareAion2BodyPreview(doc, request, report) {
  const composition = request.composition;
  if (request.version !== 'GAME_Aion2' || !composition?.reference?.startsWith('tablelink:') ||
      !/^(?:\/Game|AION2\/Content)\/UnrealData\/PcResourceTable\.uasset$/i.test(composition.table)) return null;
  const [gender, root] = Object.entries(playerRoots).find(([, r]) => r.rows.includes(composition.row) && r.mesh === report.source) ?? [];
  if (!root) return null;

  const slots = report.materialSlots ?? [];
  const bodySlots = slots.filter(slot => slot.source === root.body);
  if (bodySlots.length !== 1 || !slots.some(slot => slot.slot === 'M_Hide')) return null;

  // Match the exact source material on this root before merging parts.
  // CUE can label it GF_BaseBody_Naked instead of the UE asset slot Body.
  const primitives = (doc.meshes ?? []).flatMap(mesh => mesh.primitives);
  const body = primitives.filter(p => doc.materials?.[p.material]?.name === bodySlots[0].slot);
  const hide = primitives.filter(p => doc.materials?.[p.material]?.name === 'M_Hide');
  if (body.length !== 1 || hide.length !== 1) return null;
  body[0].extras = { ...body[0].extras, studioSourceSectionHidden: true };
  const defaultAssembly = gender === 'female' && baseParts.every(source => report.parts?.some(part => part.source === source));
  return {
    profile: defaultAssembly ? 'aion2-kr-female' : null,
    source: root.mesh,
    hiddenSlot: 'Body',
    gender,
    basis: root.observed ? 'patch128-observed-player-main-mesh' : 'patch128-same-main-mesh-path-unobserved-male',
    observed: root.observed
  };
}
