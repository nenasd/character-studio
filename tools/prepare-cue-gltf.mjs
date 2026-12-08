import fs from 'node:fs/promises';
import path from 'node:path';
import {bindMaterialTextures} from './material-textures.mjs';

// CUE's GLB writer uses SwapYZ(x,y,z)=(x,z,y), quat=(x,z,y,-w).
// Motion samples are emitted by the same upstream functions in cue-worker.
export async function prepareCue(report, output, {motionOnly=false,referenceModel,normalPrograms,aion2EyeColor=false,deferredBatchBytes=0}={}) {
  let doc;
  if(motionOnly){
    const ref=JSON.parse(await fs.readFile(referenceModel,'utf8'));
    doc={asset:{version:'2.0'},scene:ref.scene??0,scenes:ref.scenes,nodes:ref.nodes.map(n=>Object.fromEntries(['name','children','translation','rotation','scale','matrix'].filter(k=>n[k]!==undefined).map(k=>[k,n[k]]))),skins:(ref.skins??[]).map(s=>({joints:s.joints,...(s.skeleton===undefined?{}:{skeleton:s.skeleton})})),meshes:[],buffers:[{uri:'geometry.bin',byteLength:4}]};
    await fs.writeFile(path.join(output,'geometry.bin'),Buffer.alloc(4));
  }else {
  const glb = await fs.readFile(report.model);
  if (glb.readUInt32LE(0) !== 0x46546c67 || glb.readUInt32LE(4) !== 2 || glb.readUInt32LE(8) !== glb.length) throw new Error('Invalid source GLB');
  doc = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  const chunks = []; let offset = 12;
  while (offset + 8 <= glb.length) {
    const size = glb.readUInt32LE(offset), type = glb.readUInt32LE(offset + 4);
    if (type === 0x004e4942) chunks.push(glb.subarray(offset + 8, offset + 8 + size));
    offset += 8 + size;
  }
  if (chunks.length !== 1 || !doc.meshes?.length) throw new Error('GLB mesh/buffer missing');
  doc.buffers[0].uri = 'geometry.bin'; await fs.writeFile(path.join(output, 'geometry.bin'), chunks[0]);
  }
  const materialBindings = await bindMaterialTextures(doc,report.materialSlots,output,{normalPrograms,aion2EyeColor});
  const jointIndices = new Set((doc.skins ?? []).flatMap(s => s.joints));
  const nodes = new Map();
  for (const i of jointIndices) {
    const name = doc.nodes[i].name;
    if (nodes.has(name)) throw new Error('Ambiguous duplicate bone: ' + name);
    nodes.set(name, i);
  }
  // Motion data goes into a target document: the model itself, or (deferred transport) self-contained
  // GLB batches that carry the same skeleton nodes so the viewer loads one batch only when a clip is chosen.
  const skeleton = () => ({ asset: { version: '2.0' }, scene: doc.scene ?? 0, scenes: doc.scenes, nodes: doc.nodes.map(n => Object.fromEntries(['name', 'children', 'translation', 'rotation', 'scale', 'matrix'].filter(k => n[k] !== undefined).map(k => [k, n[k]]))), skins: (doc.skins ?? []).map(s => ({ joints: s.joints, ...(s.skeleton === undefined ? {} : { skeleton: s.skeleton }) })), buffers: [], bufferViews: [], accessors: [], animations: [] });
  const target = d => ({ doc: d, pieces: [], length: 0, buffer: d.buffers.length });
  function accessor(t, values, type) {
    const flat = values.flat(); if (!flat.every(Number.isFinite)) throw new Error('Nonfinite original motion');
    const b = Buffer.alloc(flat.length * 4); flat.forEach((v, i) => b.writeFloatLE(v, i * 4));
    t.doc.bufferViews ??= []; t.doc.accessors ??= [];
    const view = t.doc.bufferViews.length; t.doc.bufferViews.push({ buffer: t.buffer, byteOffset: t.length, byteLength: b.length });
    t.pieces.push(b); t.length += b.length;
    const index = t.doc.accessors.length;
    t.doc.accessors.push({ bufferView: view, componentType: 5126, count: values.length, type, ...(type === 'SCALAR' ? { min: [values[0]], max: [values.at(-1)] } : {}) });
    return index;
  }
  function constantChannel(values) {
    const f32 = Float32Array.from(values.flat()), bits = new Uint32Array(f32.buffer), n = values[0].length;
    for (let i = n; i < bits.length; i++) if (bits[i] !== bits[i % n]) return false;
    return true;
  }
  async function writeBatch(t, file) {
    t.doc.buffers.push({ byteLength: t.length });
    const json = Buffer.from(JSON.stringify(t.doc)), jsonLength = Math.ceil(json.length / 4) * 4, binLength = Math.ceil(t.length / 4) * 4;
    const head = Buffer.alloc(20); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + jsonLength + binLength, 8); head.writeUInt32LE(jsonLength, 12); head.writeUInt32LE(0x4e4f534a, 16);
    const binHead = Buffer.alloc(8); binHead.writeUInt32LE(binLength, 0); binHead.writeUInt32LE(0x004e4942, 4);
    await fs.writeFile(file, Buffer.concat([head, json, Buffer.alloc(jsonLength - json.length, 0x20), binHead, ...t.pieces, Buffer.alloc(binLength - t.length)]));
  }
  const motionReport = [], batches = [];
  let current = deferredBatchBytes ? null : target(doc);
  if (!deferredBatchBytes) doc.animations ??= [];
  const flush = async () => { if (!current?.doc.animations.length) return; const file = `motion-batches/${batches.length}.glb`; await fs.mkdir(path.join(output, 'motion-batches'), { recursive: true }); await writeBatch(current, path.join(output, file)); batches.push(file); current = null; };
  for (const file of report.motions ?? []) {
    const clip = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!current) current = target(skeleton());
    const anim = { name: clip.name, samplers: [], channels: [] };
    const time = accessor(current, Array.from({ length: clip.frames }, (_, i) => i / clip.fps), 'SCALAR');
    let constantTime;
    let mapped = 0;
    for (const track of clip.tracks) {
      const node = nodes.get(track.bone); if (node === undefined) continue;
      mapped++;
      let previous;
      const rotations = track.rotations.map(q => {
        const size = Math.hypot(...q); if (!Number.isFinite(size) || size < 1e-8) throw new Error('Invalid original quaternion');
        let value = q.map(v => v / size);
        if (previous && previous.reduce((s, v, i) => s + v * value[i], 0) < 0) value = value.map(v => -v);
        previous = value; return value;
      });
      for (const [kind, values, type] of [['translation', track.translations, 'VEC3'], ['rotation', rotations, 'VEC4'], ['scale', track.scales, 'VEC3']]) {
        if (values.length !== clip.frames) throw new Error('Motion frame count mismatch');
        // Deferred batches store a channel whose float32 samples are bit-identical in every frame as one key:
        // sampling returns the same value at every time. The clip's first channel keeps all keys (clip length).
        const single = deferredBatchBytes && anim.samplers.length && constantChannel(values);
        if (single && constantTime === undefined) constantTime = accessor(current, [0], 'SCALAR');
        const sampler = anim.samplers.length; anim.samplers.push({ input: single ? constantTime : time, output: accessor(current, single ? [values[0]] : values, type), interpolation: 'LINEAR' });
        anim.channels.push({ sampler, target: { node, path: kind } });
      }
    }
    if (!mapped) throw new Error('No exact skeleton joints in original motion');
    current.doc.animations.push(anim);
    const row = { source: clip.source, name: clip.name, frames: clip.frames, mappedBones: mapped, sourceBones: clip.tracks.length };
    if (deferredBatchBytes) Object.assign(row, { file: `motion-batches/${batches.length}.glb`, clip: current.doc.animations.length - 1, lazy: true, duration: clip.frames > 1 ? (clip.frames - 1) / clip.fps : 0, tracks: mapped * 3 });
    motionReport.push(row);
    if (deferredBatchBytes && current.length >= deferredBatchBytes) await flush();
  }
  if (deferredBatchBytes) await flush();
  else if (current.length) { doc.buffers.push({ uri: 'motions.bin', byteLength: current.length }); await fs.writeFile(path.join(output, 'motions.bin'), Buffer.concat(current.pieces)); }
  await fs.writeFile(path.join(output, 'character.gltf'), JSON.stringify(doc));
  return { model: 'character.gltf', motions: motionReport, motionBatches: batches, meshes: doc.meshes.length, bones: nodes.size, materialBindings };
}
