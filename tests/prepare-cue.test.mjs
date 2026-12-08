import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareCue } from '../tools/prepare-cue-gltf.mjs';

test('source bridge preserves geometry and exact joints, normalizes quaternion continuity and refuses invalid motion', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cue-bridge-'));
  try {
    const doc = { asset: { version: '2.0' }, buffers: [{ byteLength: 4 }], meshes: [{}], nodes: [{ name: 'bone' }], skins: [{ joints: [0] }] };
    const text = Buffer.from(JSON.stringify(doc)); const jsonLength = Math.ceil(text.length / 4) * 4;
    const glb = Buffer.alloc(32 + jsonLength, 0x20); glb.writeUInt32LE(0x46546c67, 0); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(jsonLength, 12); glb.writeUInt32LE(0x4e4f534a, 16); text.copy(glb, 20);
    glb.writeUInt32LE(4, 20 + jsonLength); glb.writeUInt32LE(0x004e4942, 24 + jsonLength); Buffer.from([1, 2, 3, 4]).copy(glb, 28 + jsonLength);
    await fs.writeFile(path.join(dir, 'source.glb'), glb);
    const clip = { name: 'original', frames: 2, fps: 30, tracks: [{ bone: 'bone', translations: [[0, 0, 0], [1, 2, 3]], rotations: [[0, 0, 0, 2], [0, 0, 0, -2]], scales: [[1, 1, 1], [1, 1, 1]] }] };
    const motion = path.join(dir, 'motion.json'); await fs.writeFile(motion, JSON.stringify(clip));
    const result = await prepareCue({ model: path.join(dir, 'source.glb'), motions: [motion] }, dir);
    assert.equal(result.motions[0].mappedBones, 1); assert.equal(result.motions[0].frames, 2);
    assert.deepEqual(await fs.readFile(path.join(dir, 'geometry.bin')), Buffer.from([1, 2, 3, 4]));
    const output = JSON.parse(await fs.readFile(path.join(dir, 'character.gltf'), 'utf8'));
    const bytes = await fs.readFile(path.join(dir, 'motions.bin'));
    const sampler = output.animations[0].samplers[1]; const view = output.bufferViews[output.accessors[sampler.output].bufferView];
    assert.equal(bytes.readFloatLE(view.byteOffset + 12), 1); assert.equal(bytes.readFloatLE(view.byteOffset + 28), 1);
    clip.tracks[0].bone = 'different-bone'; await fs.writeFile(motion, JSON.stringify(clip));
    await assert.rejects(prepareCue({ model: path.join(dir, 'source.glb'), motions: [motion] }, dir), /exact skeleton/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('deferred transport writes self-contained GLB motion batches (bit-identical constant channels as one key) and lazy rows; the reference model keeps no motion data', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cue-batches-'));
  try {
    const ref = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'root', children: [1] }, { name: 'bone', translation: [0, 1, 0] }], skins: [{ joints: [0, 1] }] };
    await fs.writeFile(path.join(dir, 'ref.gltf'), JSON.stringify(ref));
    const motions = [];
    for (const [i, frames] of [[0, 3], [1, 2], [2, 4]]) {
      const clip = { name: 'clip' + i, source: 'pkg/clip' + i, frames, fps: 30, tracks: [{ bone: 'bone', translations: Array.from({ length: frames }, (_, f) => [f, i, 0]), rotations: Array.from({ length: frames }, () => [0, 0, 0, 1]), scales: Array.from({ length: frames }, () => [1, 1, 1]) }, { bone: 'missing', translations: [], rotations: [], scales: [] }] };
      const file = path.join(dir, `m${i}.json`); await fs.writeFile(file, JSON.stringify(clip)); motions.push(file);
    }
    const out = path.join(dir, 'out'); await fs.mkdir(out);
    const result = await prepareCue({ motions }, out, { motionOnly: true, referenceModel: path.join(dir, 'ref.gltf'), deferredBatchBytes: 120 });
    assert.deepEqual(result.motionBatches, ['motion-batches/0.glb', 'motion-batches/1.glb']);
    assert.deepEqual(result.motions.map(m => [m.file, m.clip, m.lazy, m.tracks]), [['motion-batches/0.glb', 0, true, 3], ['motion-batches/0.glb', 1, true, 3], ['motion-batches/1.glb', 0, true, 3]]);
    assert.deepEqual(result.motions.map(m => m.duration), [2 / 30, 1 / 30, 3 / 30]);
    const model = JSON.parse(await fs.readFile(path.join(out, 'character.gltf'), 'utf8'));
    assert.equal(model.animations, undefined); assert.equal(await fs.stat(path.join(out, 'motions.bin')).catch(() => null), null);
    for (const [file, names] of [['0.glb', ['clip0', 'clip1']], ['1.glb', ['clip2']]]) {
      const glb = await fs.readFile(path.join(out, 'motion-batches', file));
      assert.equal(glb.readUInt32LE(0), 0x46546c67); assert.equal(glb.readUInt32LE(8), glb.length);
      const jsonLength = glb.readUInt32LE(12), doc = JSON.parse(glb.subarray(20, 20 + jsonLength).toString());
      assert.equal(glb.readUInt32LE(24 + jsonLength), 0x004e4942);
      const bin = glb.subarray(28 + jsonLength, 28 + jsonLength + glb.readUInt32LE(20 + jsonLength));
      assert.equal(bin.length % 4, 0); assert.equal(doc.buffers.length, 1); assert.equal(doc.buffers[0].uri, undefined); assert.ok(doc.buffers[0].byteLength <= bin.length);
      assert.deepEqual(doc.nodes.map(n => n.name), ['root', 'bone']); assert.deepEqual(doc.skins, [{ joints: [0, 1] }]);
      assert.deepEqual(doc.animations.map(a => a.name), names);
      const translation = doc.animations.at(-1).channels.find(c => c.target.path === 'translation'), acc = doc.accessors[doc.animations.at(-1).samplers[translation.sampler].output], view = doc.bufferViews[acc.bufferView];
      assert.equal(translation.target.node, 1); assert.equal(bin.readFloatLE(view.byteOffset + 12), 1);
      for (const anim of doc.animations) {
        const count = path => doc.accessors[anim.samplers[anim.channels.find(c => c.target.path === path).sampler].output].count, input = path => doc.accessors[anim.samplers[anim.channels.find(c => c.target.path === path).sampler].input];
        assert.equal(count('translation'), input('translation').count, 'first channel keeps every key (clip length)');
        assert.ok(input('translation').count > 1);
        for (const p of ['rotation', 'scale']) { assert.equal(count(p), 1, p + ' constant channel stored as one key'); assert.deepEqual([input(p).count, input(p).max], [1, [0]]); }
      }
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
