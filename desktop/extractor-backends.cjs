const path = require('node:path');
const fs = require('node:fs/promises');
const {selectReader}=require('./import-contract.cjs');
const extractorCacheSlots=['source-inventory','source-asset-paths','motion-relations','motion-bindings'];
const backends = {
  cue4parse: { engine: 'unreal', version: '1.2.2.202610-instances4-motions6-memory6-physics3-tangent1-catalog1-paths1-mapneed1-recipes1-vtrial1-sharedshader3-detex1-selfcontained1-sm6dxil3-sm6vs1-tablelinks1-blender3-reftex1-assignedabp3-registry1-structure1', executable: '.cache/extractors/cue4parse-v47-structured/CharacterStudio.Cue.exe',
    dependencyFiles:[
      'tools/wardrobe/assemble-worker.mjs','tools/wardrobe/assemble.mjs','tools/wardrobe/catalog-source.mjs',
      'tools/wardrobe/extract-parts.mjs','tools/wardrobe/slot-catalog.mjs',
      'tools/wardrobe/providers/aion2.json','tools/wardrobe/providers/aion2-rules.mjs'
    ]
  },
  assetstudiomod: { engine: 'unity', version: '0.19.0-renderer-contracts5-safety2-materials3-runtime2-post1-context4-motions7-source3-memory6-parts2-inputdiag1-shardpath1-companions1-structure1-player-version1', executable: '.cache/extractors/unity-v21-player-version/CharacterStudio.Unity.exe', sourceFormats:['unity-bundle','unity-serialized'],requiresExplicitInputs:true },
  animestudio: {engine:'unity',version:'1.7.0-source1-model1-memory6-structure1',executable:'.cache/extractors/animestudio-v12-structured/CharacterStudio.AnimeHost.exe',motionBatchProtocol:'native-clips-v1',motionSearchModes:['indexed'],sourceFormats:['mhy1'],operations:['index','export','motions'],profiles:['ZZZ'],requiresProfileProbe:true,dependencyFiles:['extraction/zzz/tools/AnimeStudioUltimate/bin/AnimeStudio.dll','extraction/zzz/tools/AnimeStudioUltimate/bin/AnimeStudio.Utility.dll','tools/anime_reader_output.py','tools/anime_model_worker.py','tools/anime_motion_worker.py','tools/anime_controller_refs.py','tools/native_motion_sources.py','tools/unity_body_selection.py','tools/source_morph_tracks.py','tools/worker_runtime.py','tools/anime_request_plan.py','tools/build-anime-source-plan.py','tools/anime_route_discovery.py','tools/anime_owner_plan.py','tools/anime_owner_controls.py','tools/anime_render_proxies.py','tools/anime_native_plan.py','tools/anime_planned_load.py','tools/anime_selected_assets.py','tools/anime_body_reader.py','tools/anime_hierarchy.py','tools/anime_bundle_addresses.py','tools/unity_cab_plan.py','tools/unity_native_routes.py','tools/resource_file_manifest.py','tools/unity_config_fields.py','tools/unity_asset_paths.py','tools/export-unity.py','tools/unity_gltf.py','tools/unity_components.py','tools/unity_bridge.py','tools/unity_source_refs.py','tools/unity_material_snapshot.py','tools/unity_shader_snapshot.py','tools/unity_texture_quality.py']}
};
async function backendStatus(workspace) {
  return Promise.all(Object.entries(backends).map(async ([id, b]) => ({ id, ...b, available: await fs.access(path.join(workspace, b.executable)).then(() => true, () => false) })));
}
function backendFor(engine,binding) {return selectReader(engine,binding,backends);}
module.exports = { backends, backendStatus, backendFor, extractorCacheSlots };

