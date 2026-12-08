import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import pngjs from 'pngjs';
import { sampleMaterialImage } from './material-bake.mjs';

const { PNG } = pngjs;
const eyeMaster = '/Game/Material/Chr/MM/Cstm/CMM_Eye.CMM_Eye';
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const mix = (a, b, weight) => a + (b - a) * weight;
const srgbByte = value => {
  const v = clamp(value);
  return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
};

async function readMask(ref) {
  const bytes = await fs.readFile(ref.file);
  if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 2048 ** 2) {
    throw Error('눈 마스크를 PNG 이미지로 읽을 수 없습니다.');
  }
  return PNG.sync.read(bytes);
}

export async function applyAion2EyeColor(doc, slot, targets, row, output, textureFor) {
  if (!slot.parentChain?.includes(eyeMaster) || targets.some(material => material.pbrMetallicRoughness?.baseColorTexture)) return;
  const inputs = slot.materialState?.parameters ?? [];
  const parameter = name => inputs.find(entry => entry.name === name && entry.association === 'GlobalParameter')?.value;
  const scalar = (name, fallback) => Number.isFinite(parameter(name)) ? parameter(name) : fallback;
  const color = name => {
    const value = parameter(name);
    if (!Array.isArray(value) || value.length < 3 || !value.slice(0, 3).every(Number.isFinite)) throw Error(`눈 재질에 ${name} 값이 없습니다.`);
    return value;
  };
  const maskRef = name => slot.textures?.find(ref => ref.parameter === name && ref.file && ref.source && ref.parameterAssociation === 'GlobalParameter');

  try {
    const geometry = (doc.meshes ?? []).flatMap(mesh => mesh.primitives ?? []).filter(primitive => targets.includes(doc.materials[primitive.material]));
    // Player eye UV0 puts the forward lens at (0.5, 0.5) in both eye primitives.
    // Require that layout before using a UV-space approximation of the failed base pass.
    if (!geometry.length || geometry.some(primitive => {
      const uv = doc.accessors?.[primitive.attributes?.TEXCOORD_0];
      return uv?.type !== 'VEC2' || ![0, 1].every(axis => uv.min?.[axis] >= 0 && uv.min[axis] < 0.25 && uv.max?.[axis] > 0.75 && uv.max[axis] <= 1);
    })) throw Error('눈 메시의 원본 UV0 배치를 확인할 수 없습니다.');

    const iris = maskRef('IrisMasks'), pupil = maskRef('PupilTex');
    if (!iris || !pupil) throw Error('원본 홍채 또는 동공 마스크가 없습니다.');
    const [irisMask, pupilMask] = await Promise.all([readMask(iris), readMask(pupil)]);
    const mid = color('IrisColor_Mid'), edge = color('IrisColor_Edge');
    const pupilColor = color('Pupil_Color'), sclera = color('Sclera_Color');
    const size = 256, image = new PNG({ width: size, height: size }), weights = new PNG({ width: size, height: size * 2 });
    const radius = 0.16 * clamp(scalar('Iris_Scale', 1), 0.5, 1.6);
    const pupilScale = clamp(scalar('Pupil_Scale', 1), 0.5, 1.6);
    const brightness = clamp(scalar('Iris_Brightness', 1), 0, 3);
    const scleraBrightness = clamp(1 + scalar('ScleraBrightness', 0));
    const border = clamp(scalar('IrisBorder_Width', 0.04), 0.015, 0.18);
    const sampled = { wrapS: 'TA_Clamp', wrapT: 'TA_Clamp' };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) / size - 0.5) / radius, dy = ((y + 0.5) / size - 0.5) / radius;
      const distance = Math.hypot(dx, dy), irisWeight = clamp((1 - distance) * radius * size);
      const offset = (y * size + x) * 4;
      let thread = 1, pupilWeight = 0;
      if (irisWeight) {
        // The masks are data textures. Green carries iris texture variation;
        // the pupil texture has a dark silhouette against a white background.
        thread = mix(0.45, 1.2, sampleMaterialImage(irisMask, sampled, 0.5 + dx / 2, 0.5 + dy / 2)[1]);
        pupilWeight = 1 - sampleMaterialImage(pupilMask, sampled, 0.5 + dx / (2 * pupilScale), 0.5 + dy / (2 * pupilScale))[0];
      }
      const edgeWeight = clamp((distance - 0.35) / 0.65);
      const rim = 1 - 0.55 * clamp((distance - (1 - border * 3)) / (border * 3));
      // The top half stores iris RG and pupil B, the bottom half stores the
      // sclera weight. Keep both halves opaque so canvas cannot premultiply masks.
      const irisFactor = (1 - pupilWeight) * irisWeight * brightness * thread * rim;
      weights.data[offset] = Math.round(255 * irisFactor * (1 - edgeWeight) / 4);
      weights.data[offset + 1] = Math.round(255 * irisFactor * edgeWeight / 4);
      weights.data[offset + 2] = Math.round(255 * irisWeight * pupilWeight);
      weights.data[offset + 3] = 255;
      weights.data[image.data.length + offset] = Math.round(255 * (1 - irisWeight) * scleraBrightness);
      weights.data[image.data.length + offset + 3] = 255;
      for (let channel = 0; channel < 3; channel++) {
        const irisColor = mix(mid[channel], edge[channel], edgeWeight) * brightness * thread * rim;
        image.data[offset + channel] = srgbByte(mix(sclera[channel] * scleraBrightness, mix(irisColor, pupilColor[channel], pupilWeight), irisWeight));
      }
      image.data[offset + 3] = 255;
    }

    async function bindImage(bitmap, role, srgb) {
      const png = PNG.sync.write(bitmap), digest = crypto.createHash('sha256').update(png).digest('hex').slice(0, 20);
      const file = path.join(output, `eye-${crypto.randomUUID()}.png`);
      try {
        await fs.writeFile(file, png, { flag: 'wx' });
        return await textureFor({ file, source: `derived:aion2-eye:${role}:${digest}`, srgb, wrapS: 'TA_Clamp', wrapT: 'TA_Clamp' });
      } finally { await fs.rm(file, { force: true }); }
    }
    const index = await bindImage(image, 'base', true), mask = await bindImage(weights, 'weights', false);
    for (const material of targets) {
      material.pbrMetallicRoughness = { ...material.pbrMetallicRoughness, baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index }, metallicFactor: 0, roughnessFactor: 0.3 };
      material.extras ??= {};
      material.extras.studioAion2Colors = { kind: 'eye', version: 1, mask: { index: mask }, mid: mid.slice(0, 3), edge: edge.slice(0, 3), pupil: pupilColor.slice(0, 3), sclera: sclera.slice(0, 3) };
    }
    row.channels.baseColor = { status: 'bound', evidence: 'aion2-source-eye-mask-bake-approximation', source: slot.source, width: size, height: size, srgb: true, texCoord: 0 };
    row.unresolved = row.unresolved.filter(ref => ![iris, pupil].some(input => ref.parameter === input.parameter && ref.source === input.source));
    row.materialState.applied.eyeColor = { model: 'source-mask-base-color-approximation', iris: iris.source, pupil: pupil.source, originalShaderReproduced: false };
  } catch (error) {
    row.materialState.issues.push({ role: 'eyeColor', code: 'aion2-eye-bake-unavailable', detail: error.message });
  }
}
