import { BufferAttribute, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, SRGBColorSpace } from 'three';

const clamp = value => Math.max(0, Math.min(1, value));
const srgbByte = value => {
  const v = clamp(value);
  return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
};
const fields = { hair: ['root', 'tip'], eye: ['mid', 'edge', 'pupil', 'sclera'] };

function validConfig(config, mesh) {
  return config?.version === 1 && Object.hasOwn(fields, config.kind) && mesh.geometry.hasAttribute('uv') &&
    fields[config.kind].every(key => Array.isArray(config[key]) && config[key].length === 3 && config[key].every(Number.isFinite)) &&
    (config.kind === 'eye' || (mesh.geometry.hasAttribute('uv1') && Number.isFinite(config.gain) && config.gain > 0 &&
      Number.isFinite(config.power) && config.power > 0 && Number.isFinite(config.cutoff) && config.cutoff > 0 && config.cutoff <= 1));
}

export async function prepareAion2AppearanceColors(gltf) {
  const sources = new Map();
  gltf.scene.traverse(mesh => {
    const material = mesh.material;
    const config = material?.userData?.studioAion2Colors;
    if (mesh.isMesh && validConfig(config, mesh) && Number.isInteger(config.mask?.index) && gltf.parser.json.textures?.[config.mask.index]) sources.set(material, config);
  });
  for (const [material, config] of sources) {
    try {
      const mask = await gltf.parser.getDependency('texture', config.mask.index);
      const { width, height } = mask?.image ?? {};
      if (!(width > 0 && height > 0) || (config.kind === 'eye' && height !== width * 2)) throw Error('색상 마스크 이미지 형식이 맞지 않습니다.');
      material.studioColorMask = mask;
    }
    catch (error) { (material.userData.studioOptionalFailures ??= []).push({ feature: 'aion2-appearance-colors', message: error.message }); }
  }
}

function readPixels(source, maxSize) {
  const image = source.image, scale = Math.min(1, maxSize / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

function colorTexture(width, height, sampler) {
  const texture = new DataTexture(new Uint8Array(width * height * 4), width, height);
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = sampler.flipY;
  texture.wrapS = sampler.wrapS; texture.wrapT = sampler.wrapT;
  texture.magFilter = LinearFilter; texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

export function recolorEyeMap(output, mask, { mid, edge, pupil, sclera }) {
  for (let i = 0; i < output.length; i += 4) {
    const m = mask[i] * 4 / 255, e = mask[i + 1] * 4 / 255;
    const p = mask[i + 2] / 255, s = mask[output.length + i] / 255;
    for (let c = 0; c < 3; c++) output[i + c] = srgbByte(mid[c] * m + edge[c] * e + pupil[c] * p + sclera[c] * s);
    output[i + 3] = 255;
  }
}

const dyeNames = ['RootColor', 'TipColor'].map(name => [...'RGB'].map(channel => name + '_' + channel));

function hairDye(material, config) {
  const parameters = material.userData.studioRuntimeParameters;
  if (dyeNames.flat().every(name => Number.isFinite(parameters?.[name]?.defaultValue))) {
    return (root, tip) => [root, tip].forEach((rgb, end) => {
      dyeNames[end].forEach((name, channel) => {
        parameters[name].value = rgb?.[channel] ?? parameters[name].defaultValue;
      });
    });
  }

  // Older packages baked the root/tip uniforms into the shader graph. Tint its
  // lit input in place so the same coverage program and geometry are still used.
  const amount = { value: 0 };
  const rootColor = { value: new Color() }, tipColor = { value: new Color() };
  const fromRoot = { value: new Color().fromArray(config.root) }, fromTip = { value: new Color().fromArray(config.tip) };
  const previousShader = material.onBeforeCompile, previousKey = material.customProgramCacheKey.bind(material), key = previousKey();
  material.defines ??= {};
  material.defines.USE_UV1 = '';
  material.onBeforeCompile = function (shader, renderer) {
    previousShader.call(this, shader, renderer);
    Object.assign(shader.uniforms, { studioDyeAmount: amount, studioDyeRoot: rootColor, studioDyeTip: tipColor, studioDyeFromRoot: fromRoot, studioDyeFromTip: fromTip });
    shader.vertexShader = 'varying float studioDyePosition;\n' + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nstudioDyePosition=clamp(uv1.y,0.0,1.0);');
    shader.fragmentShader = `varying float studioDyePosition;
uniform float studioDyeAmount;
uniform vec3 studioDyeRoot,studioDyeTip,studioDyeFromRoot,studioDyeFromTip;
` + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
if(studioDyeAmount>0.0){
  vec3 weights=vec3(0.2126,0.7152,0.0722);
  float original=dot(mix(studioDyeFromRoot,studioDyeFromTip,studioDyePosition),weights);
  float detail=clamp(dot(diffuseColor.rgb,weights)/max(original,0.001),0.0,2.0);
  diffuseColor.rgb=detail*mix(studioDyeRoot,studioDyeTip,studioDyePosition);
}`);
  };
  material.customProgramCacheKey = () => key + ':aion2-hair-dye-v1';
  material.needsUpdate = true;
  return (root, tip) => {
    amount.value = Number(!!(root || tip));
    rootColor.value.fromArray(root ?? config.root);
    tipColor.value.fromArray(tip ?? config.tip);
  };
}

function portableHair(source, config) {
  const mask = source.studioColorMask;
  const { width, height, data } = readPixels(mask, 2048);
  const map = colorTexture(width, height, mask), rgba = map.image.data;
  for (let i = 0; i < data.length; i += 4) {
    const strand = srgbByte(0.64 + 0.36 * data[i] / 255);
    rgba[i] = rgba[i + 1] = rgba[i + 2] = strand;
    rgba[i + 3] = Math.round(255 * clamp((config.gain * data[i + 1] / 255) ** config.power));
  }
  map.needsUpdate = true;
  const material = new MeshStandardMaterial({
    name: source.name, map, side: source.side, normalMap: source.normalMap,
    roughness: 0.55, metalness: 0, alphaTest: config.cutoff, vertexColors: true,
  });
  if (source.normalScale) material.normalScale.copy(source.normalScale);
  return material;
}

export function fillHairGradient(color, uv, root, tip) {
  for (let i = 0; i < uv.count; i++) {
    const t = clamp(uv.getY(i));
    color.setXYZ(i, root[0] * (1 - t) + tip[0] * t, root[1] * (1 - t) + tip[1] * t, root[2] * (1 - t) + tip[2] * t);
  }
  color.needsUpdate = true;
}

export function createAion2AppearanceColors(root) {
  const indexed = new Map(), defaults = {}, scope = root._studioResources;
  root.traverse(mesh => {
    const material = mesh.material, config = material?.userData?.studioAion2Colors;
    if (!mesh.isMesh || !material?.studioColorMask?.image || !validConfig(config, mesh)) return;
    if (!indexed.has(material)) indexed.set(material, { material, config, originalMap: material.map });
  });
  const entries = [...indexed.values()];
  if (!entries.length) return null;

  const hex = rgb => '#' + new Color().fromArray(rgb).getHexString();
  const linear = color => new Color(color).toArray();
  for (const { config } of entries) {
    if (config.kind === 'hair') { defaults.hairRoot ??= hex(config.root); defaults.hairTip ??= hex(config.tip); }
    else { defaults.iris ??= hex(config.mid); defaults.pupil ??= hex(config.pupil); }
  }
  let values = {};

  function update(kind) {
    const hair = kind === 'hair', first = hair ? 'hairRoot' : 'iris', second = hair ? 'hairTip' : 'pupil';
    const firstColor = values[first] && linear(values[first]), secondColor = values[second] && linear(values[second]);
    for (const entry of entries.filter(row => row.config.kind === kind)) {
      const { config, material, originalMap } = entry;
      if (hair) {
        if (firstColor || secondColor) entry.dye ??= hairDye(material, config);
        entry.dye?.(firstColor, secondColor);
        continue;
      }
      if (!firstColor && !secondColor) {
        if (material.map !== originalMap) { material.map = originalMap; material.needsUpdate = true; }
        continue;
      }
      if (!entry.map) {
        const mask = material.studioColorMask, { width, height, data } = readPixels(mask, 512);
        entry.map = colorTexture(width, height / 2, originalMap ?? mask);
        entry.weights = data;
        scope?.texture(entry.map);
      }
      const edge = firstColor ? firstColor.map((value, c) => value * (config.edge[c] + 0.02) / (config.mid[c] + 0.02)) : config.edge;
      recolorEyeMap(entry.map.image.data, entry.weights, { mid: firstColor || config.mid, edge, pupil: secondColor || config.pupil, sclera: config.sclera });
      entry.map.needsUpdate = true;
      if (material.map !== entry.map) { material.map = entry.map; material.needsUpdate = true; }
    }
  }

  return {
    defaults, get values() { return { ...values }; },
    exportHair(material) {
      const entry = indexed.get(material), config = entry?.config;
      if (config?.kind !== 'hair' || (!values.hairRoot && !values.hairTip)) return null;
      entry.portable ??= portableHair(material, config);
      scope?.material(entry.portable);
      const root = values.hairRoot ? linear(values.hairRoot) : config.root;
      const tip = values.hairTip ? linear(values.hairTip) : config.tip;
      return {
        material: entry.portable,
        applyColors(geometry) {
          const uv = geometry.getAttribute('uv1');
          const color = new BufferAttribute(new Float32Array(uv.count * 3), 3);
          fillHairGradient(color, uv, root, tip);
          geometry.setAttribute('color', color);
        },
      };
    },
    set(key, value) {
      if (!Object.hasOwn(defaults, key) || !/^#[0-9a-f]{6}$/i.test(value)) return;
      const previous = values;
      values = { ...values, [key]: value };
      try { update(key.startsWith('hair') ? 'hair' : 'eye'); }
      catch (error) { values = previous; throw error; }
    },
    restore(colorValues) {
      values = Object.fromEntries(Object.entries(colorValues ?? {}).filter(([key, value]) => Object.hasOwn(defaults, key) && /^#[0-9a-f]{6}$/i.test(value)));
      update('hair'); update('eye');
    },
  };
}
