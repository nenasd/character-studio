import fs from 'node:fs/promises';
const parts=['Character Studio — third-party components\n\nApplication code composes the following upstream libraries. Source files in node_modules are unmodified. Electron distribution also ships its Chromium/Node notices.\n'];
for(const [name,location,url] of [
  ['Three.js','node_modules/three/LICENSE','https://github.com/mrdoob/three.js'],
  ['fflate','node_modules/fflate/LICENSE','https://github.com/101arrowz/fflate'],
  ['pngjs','node_modules/pngjs/LICENSE','https://github.com/pngjs/pngjs'],
  ['Electron','node_modules/electron/LICENSE','https://github.com/electron/electron']
]) {
  parts.push(`\n--- ${name} ---\n${url}\n`);
  try{parts.push(await fs.readFile(location,'utf8'));}catch{if(name==='Electron')parts.push(await fs.readFile('node_modules/electron/dist/LICENSE','utf8'));else throw new Error('Missing notice: '+location);}
}
parts.push('\n--- Optional local extraction backends ---\nCUE4Parse (Apache-2.0): https://github.com/FabianFG/CUE4Parse\nAssetStudioMod (MIT): https://github.com/aelurum/AssetStudioMod\nThese are separately installed workspace tools, not bundled in this viewer executable. Their dependencies, including native codecs and FBX SDK components, have their own terms. The pinned setup and scope are documented in docs/folder-import.md and tools/extractors.lock.json.\n');
parts.push('\n--- Unity release renderer layouts ---\nGenerated from UnityPy 1.25.4 bundled TPK (AssetRipper-derived type layouts). https://github.com/K0lb3/UnityPy and https://github.com/AssetRipper/TypeTreeDumps\n');parts.push(await fs.readFile('docs/third-party/UnityPy-LICENSE.txt','utf8'));
parts.push('\n--- Optional native constructor analysis ---\nCapstone 5.0.9 (native engine 5.0.7): https://github.com/capstone-engine/capstone\npefile 2024.8.26: https://github.com/erocarrera/pefile\nThese are separately installed workspace tools.\n');for(const file of ['docs/third-party/Capstone-LICENSE.txt','docs/third-party/pefile-LICENSE.txt'])parts.push(await fs.readFile(file,'utf8'));
parts.push('\n--- Protobuf source table reader ---\nDoll Remolding Lab, MIT, commit e43f6e04169eefddb56330f8c1d7e1fc0bd39002. https://github.com/TowerworksXVI/Doll-Remolding-Lab\n');parts.push(await fs.readFile('docs/third-party/DollRemoldingLab-LICENSE.txt','utf8'));
await fs.writeFile('THIRD_PARTY_NOTICES.txt',parts.join('\n'));
