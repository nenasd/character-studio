// First-frame preparation for a newly installed model.
// Without it the first frame that draws a model compiles every shader program and uploads every texture at once;
// a wardrobe-assembled AION2 model (18 programs, 67 textures) froze the window for about 1.5 s on that one frame.
// Here the model stays hidden while its programs compile in parallel (KHR_parallel_shader_compile, same render
// target and lights as the real frame, so the same program variants) and its textures upload a few per frame.
// Nothing about the result changes: same materials, textures and quality. Any failure only reveals the model
// early, and whatever was not prepared happens on the first frame as before.

function textureValues(value, out) {
  if (!value || typeof value !== 'object') return;
  if (value.isTexture) { out.add(value); return; }
  if (Array.isArray(value)) { for (const v of value) if (v?.isTexture) out.add(v); return; }
}

// Textures a material samples: standard map slots and uniform objects (ShaderMaterial uniforms and the viewer's
// own uniform sets such as studioSurfaceUniforms), one level deep.
export function materialTextures(material, out = new Set()) {
  if (!material) return out;
  for (const value of Object.values(material)) {
    if (!value || typeof value !== 'object') continue;
    if (value.isTexture) { out.add(value); continue; }
    if (value.isColor || value.isVector2 || value.isVector3 || value.isMatrix3 || value.isMatrix4) continue;
    for (const entry of Object.values(value)) if (entry && typeof entry === 'object' && 'value' in entry) textureValues(entry.value, out);
  }
  return out;
}

export function modelTextures(root) {
  const out = new Set();
  root.traverse(node => { for (const m of [].concat(node.material ?? [])) materialTextures(m, out); });
  return [...out].filter(t => !t.isRenderTargetTexture);
}

const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * @param {object} o
 * @param {import('three').WebGLRenderer} o.renderer
 * @param {import('three').Scene} o.scene
 * @param {import('three').Camera} o.camera
 * @param {import('three').Object3D} o.model  installed model (already in the scene)
 * @param {() => import('three').WebGLRenderTarget|null} [o.target]  render target the scene is drawn into
 * @param {() => boolean} [o.current]  false once the model was replaced; preparation stops
 */
export async function prepareFirstFrame({ renderer, scene, camera, model, target = () => null, current = () => true, frameBudgetMs = 8, compileTimeoutMs = 15000, frame = nextFrame }) {
  const stats = { programs: 0, compileMs: 0, textures: 0, uploaded: 0, uploadMs: 0, frames: 0, stopped: null, error: null };
  const visible = model.visible; model.visible = false;
  try {
    const start = performance.now();
    if (typeof renderer.compileAsync === 'function') {
      const previous = renderer.getRenderTarget();
      let pending;
      try { renderer.setRenderTarget(target() ?? null); pending = renderer.compileAsync(model, camera, scene); }
      finally { renderer.setRenderTarget(previous); }
      const timedOut = await Promise.race([pending.then(() => false), delay(compileTimeoutMs).then(() => true)]);
      if (timedOut) stats.stopped = 'compile-timeout';
      stats.programs = renderer.info.programs?.length ?? 0;
    }
    stats.compileMs = Math.round(performance.now() - start);
    if (!current()) { stats.stopped = 'model-replaced'; return stats; }
    const textures = modelTextures(model); stats.textures = textures.length;
    let frameStart = performance.now();
    for (const texture of textures) {
      if (!current()) { stats.stopped = 'model-replaced'; return stats; }
      if (performance.now() - frameStart > frameBudgetMs) { await frame(); stats.frames++; frameStart = performance.now(); }
      const t = performance.now(); renderer.initTexture(texture); stats.uploadMs += performance.now() - t; stats.uploaded++;
    }
    stats.uploadMs = Math.round(stats.uploadMs);
    return stats;
  } catch (error) {
    stats.error = String(error?.message ?? error);
    return stats;
  } finally {
    if (current()) model.visible = visible;
  }
}
