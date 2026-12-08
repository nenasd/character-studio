const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const files={zzz:['tools/extract-zzz-entry.mjs','desktop/source-selection.cjs','tools/export-unity.py','tools/unity_source_refs.py','tools/unity_asset_paths.py','tools/unity_gltf.py','tools/unity_components.py','tools/unity_texture_quality.py','tools/unity_shader_snapshot.py','tools/unity-shader-inputs.mjs','tools/unity-pass-roles.mjs','src/core/unity-pass-roles.js','tools/unity-opacity.mjs','tools/unity-matcap.mjs','tools/unity-outline.mjs','tools/unity-material-inputs.mjs','tools/unity_material_snapshot.py','tools/unity-materials.mjs','tools/unity-vertex-uv.mjs','tools/material-evaluator.mjs','tools/material-bake.mjs','tools/prepare-zzz.mjs','tools/component_audit.py']};
async function pipelineSignature(root,game){const hash=crypto.createHash('sha256');for(const name of files[game]??[]){hash.update(name);hash.update(await fs.readFile(path.join(root,name)));}return hash.digest('hex');}
module.exports={pipelineSignature};
