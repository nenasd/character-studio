// Engine adapter for translated DXIL programs (tools/dxil-program.mjs): engine leaves -> viewer inputs.
// Rule: an engine value is never interpreted by its name alone. Each idiom states a reference formula; a
// sub-expression of the shader is replaced only when it equals that formula for many random assignments of its
// leaves (both branches of any engine-side switch included). Names only bind leaves to the formula's slots; a wrong
// binding makes the comparison fail. Anything not covered stays unresolved and the caller keeps the static material.
//
// Viewer inputs produced (all vectors in the engine's world axes; the viewer maps its own world axes with
// `engineAxes`, see runtime-surface-program.js):
//   camera-vector[k]  unit vector from the shaded point toward the eye (orthographic: minus the view forward)
//   light-vector[k]   unit direction toward the viewer's key directional light
//   facing-sign       +1 front face / -1 back face of the primitive as authored
//   world-normal[k], world-tangent[k], tangent-sign   interpolated vertex tangent frame
const FAIL = m => { throw Error(m); };
const K = ['a', 'b', 'condition', 'u', 'v', 'bias', 'level'];

// Leaf key used by the idioms (same spelling as dxil-program leaves).
export function leafKey(n) {
  if (n.op === 'engine') return `${n.buffer}.${n.member}+${n.at}`;
  if (n.op === 'engineFlag') return `${n.buffer}.${n.member}+${n.at}&${n.mask}`;
  if (n.op === 'input') return `${n.semantic}${n.index}.${'xyzw'[n.component]}`;
  return null;
}

const OPS = {
  add: (a, b) => a + b, subtract: (a, b) => a - b, multiply: (a, b) => a * b, divide: (a, b) => a / b,
  minimum: Math.min, maximum: Math.max, absolute: Math.abs, sqrt: Math.sqrt, rsqrt: x => 1 / Math.sqrt(x), log2: Math.log2, exp2: x => 2 ** x,
  frac: x => x - Math.floor(x), floor: Math.floor, ceil: Math.ceil, truncate: Math.trunc, sin: Math.sin, cos: Math.cos,
  round: x => { const r = Math.round(x); return Math.abs(x % 1) === .5 && r % 2 ? r - 1 : r; }, saturate: x => Math.min(1, Math.max(0, x))
};
const COMPARE = { lt: (a, b) => a < b, le: (a, b) => a <= b, gt: (a, b) => a > b, ge: (a, b) => a >= b, eq: (a, b) => a === b, ne: (a, b) => a !== b };
export function evaluate(nodes, root, env, memo = new Map()) {
  const go = i => { if (memo.has(i)) return memo.get(i); const n = nodes[i]; let r;
    if (n.op === 'constant') r = n.value;
    else if (leafKey(n)) { r = env(leafKey(n)); }
    else if (n.op === 'material') r = env('M:' + n.offset);
    else if (n.op === 'sample') r = env(`S:${n.resource}.${n.channel}`);
    else if (n.op === 'select') r = go(n.condition) !== 0 ? go(n.a) : go(n.b);
    else if (n.op === 'compare') r = COMPARE[n.operator](go(n.a), go(n.b)) ? 1 : 0;
    else if (OPS[n.op]) r = n.b !== undefined ? OPS[n.op](go(n.a), go(n.b)) : OPS[n.op](go(n.a));
    else FAIL('adapter-eval-op:' + n.op);
    memo.set(i, r); return r; };
  return go(root);
}

// Deterministic pseudo random numbers (reproducible proofs).
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const norm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };

const VIEW = 'View.View_';
const isFrontFace = k => k === 'SV_IsFrontFace0.x';
const frameInput = /^(TEXCOORD1[01](?:_centroid)?)0\.([xyzw])$/;

// Idioms. `accepts(keys)` binds leaves; `sample(r)` draws an assignment; `reference(get)` returns the vector the
// sub-expression must equal (one lane of it); `replace(lane)` is the viewer node.
export const ENGINE_IDIOMS = [
  { id: 'camera-vector',
    // P = (SV_Position.xyz,1) x M (row-major float4x4), p = P.xyz / P.w; perspective: -p/|p|; orthographic: -ViewForward.
    accepts: keys => keys.some(k => k.startsWith(VIEW + 'SVPositionToTranslatedWorld+')) && keys.every(k => /^SV_Position0\.[xyz]$/.test(k) || k.startsWith(VIEW + 'SVPositionToTranslatedWorld+') || k === VIEW + 'ViewToClip+60' || /^View\.View_ViewForward\+(0|4|8)$/.test(k)),
    sample: (r, trial) => { const v = new Map(); for (let i = 0; i < 16; i++) v.set(VIEW + 'SVPositionToTranslatedWorld+' + i * 4, i % 4 === 3 ? r() * .5 - .25 : r() * 4 - 2); v.set(VIEW + 'SVPositionToTranslatedWorld+60', 3 + r());
      ['x', 'y', 'z'].forEach(c => v.set('SV_Position0.' + c, r() * 2 - 1)); [0, 4, 8].forEach(o => v.set(VIEW + 'ViewForward+' + o, r() * 2 - 1)); v.set(VIEW + 'ViewToClip+60', [0, .5, 1, 2][trial % 4]); return v; },
    reference: get => { if (!(get(VIEW + 'ViewToClip+60') < 1)) return [0, 4, 8].map(o => -get(VIEW + 'ViewForward+' + o));
      const s = ['x', 'y', 'z'].map(c => get('SV_Position0.' + c)).concat(1), M = (i, j) => get(VIEW + 'SVPositionToTranslatedWorld+' + (i * 16 + j * 4));
      const P = [0, 1, 2, 3].map(j => s.reduce((t, x, i) => t + x * M(i, j), 0)); return norm(P.slice(0, 3).map(x => -x / P[3])); },
    replace: lane => ({ op: 'camera-vector', component: lane }) },
  { id: 'light-vector',
    // Two light directions; the second is used when the first points below the world XY plane: dot(n0,(0,0,1)) < 0.
    accepts: keys => keys.length > 0 && keys.every(k => /^View\.View_AtmosphereLightDirection\+(0|4|8|16|20|24)$/.test(k)),
    sample: r => new Map([0, 4, 8, 16, 20, 24].map(o => [VIEW + 'AtmosphereLightDirection+' + o, r() * 2 - 1])),
    reference: get => { const l0 = norm([0, 4, 8].map(o => get(VIEW + 'AtmosphereLightDirection+' + o))), l1 = norm([16, 20, 24].map(o => get(VIEW + 'AtmosphereLightDirection+' + o))); return l0[2] < 0 ? l1 : l0; },
    replace: lane => ({ op: 'light-vector', component: lane }) },
  { id: 'object-offset',
    // Large-world-coordinate position of the primitive origin relative to the eye:
    // (primitive tile - view tile) * 2097152 + primitive offset + view relative translation, per lane.
    // Exactly the four leaves of one lane (tile, offset, view tile, view translation) at the same component.
    accepts: keys => keys.length === 4 && keys.every(k => /\+(0|4|8)$/.test(k)) && new Set(keys.map(k => /\+(\d+)$/.exec(k)[1])).size === 1 && [/\.float4\[1\]\+/, /\.float4\[19\]\+/, /^View\.View_ViewTilePosition\+/, /^View\.View_RelativePreViewTranslation\+/].every(re => keys.filter(k => re.test(k)).length === 1) && keys.every(k => /\+(0|4|8)$/.test(k)),
    sample: (r, trial, keys) => new Map(keys.map(k => [k, /float4\[1\]|ViewTilePosition/.test(k) ? Math.round(r() * 8 - 4) : r() * 2000 - 1000])),
    reference: (get, keys) => { const pick = re => keys.filter(k => re.test(k)); const lane = o => { const g = re => { const k = pick(re).find(x => x.endsWith('+' + o)); return k ? get(k) : 0; };
      return (g(/\.float4\[1\]\+/) - g(/ViewTilePosition/)) * 2097152 + g(/\.float4\[19\]\+/) + g(/RelativePreViewTranslation/); }; return [0, 4, 8].map(lane); },
    replace: lane => ({ op: 'object-offset', component: lane }) },
  { id: 'object-center-offset',
    // Primitive position (float4[18], taken as the object bounds centre; the origin is float4[19] above) relative to the
    // camera: (primitive tile - view tile) * 2097152 + float4[18] - view relative camera origin, per lane.
    accepts: keys => keys.length === 4 && keys.every(k => /\+(0|4|8)$/.test(k)) && new Set(keys.map(k => /\+(\d+)$/.exec(k)[1])).size === 1 && [/\.float4\[1\]\+/, /\.float4\[18\]\+/, /^View\.View_ViewTilePosition\+/, /^View\.View_RelativeWorldCameraOrigin\+/].every(re => keys.filter(k => re.test(k)).length === 1),
    sample: (r, trial, keys) => new Map(keys.map(k => [k, /float4\[1\]|ViewTilePosition/.test(k) ? Math.round(r() * 8 - 4) : r() * 2000 - 1000])),
    reference: (get, keys) => { const lane = o => { const g = re => { const k = keys.find(x => re.test(x) && x.endsWith('+' + o)); return k ? get(k) : 0; };
      return (g(/\.float4\[1\]\+/) - g(/ViewTilePosition/)) * 2097152 + g(/\.float4\[18\]\+/) - g(/RelativeWorldCameraOrigin/); }; return [0, 4, 8].map(lane); },
    replace: lane => ({ op: 'object-center-offset', component: lane }) },
  { id: 'facing-sign',
    // (front ? 1 : -1) x view sign x (primitive flag ? -1 : 1): a product of pure sign factors on the face orientation.
    // The viewer's gl_FrontFacing already includes its own transform determinant, so the product maps to it.
    accepts: keys => keys.some(isFrontFace) && keys.filter(k => /&\d+$/.test(k)).length <= 1 && keys.every(k => isFrontFace(k) || k === VIEW + 'CullingSign+0' || /&\d+$/.test(k)),
    sample: (r, trial, keys) => new Map(keys.map(k => [k, isFrontFace(k) || /&\d+$/.test(k) ? (r() < .5 ? 0 : 1) : (r() < .5 ? -1 : 1)])),
    reference: (get, keys) => { let s = get('SV_IsFrontFace0.x') ? 1 : -1; for (const k of keys) { if (k === VIEW + 'CullingSign+0') s *= get(k); else if (/&\d+$/.test(k)) s *= get(k) ? -1 : 1; } return [s]; },
    replace: () => ({ op: 'facing-sign' }) }
];

// Bitangent idiom: cross(T11.xyz, T10.xyz) * T11.w for every lane proves the two interpolants are the tangent frame
// (T11 = normal with handedness in w, T10 = tangent). The tangent-space transform x*T10 + y*B + z*T11 was checked on
// AION2 (README 2026-11-10); here the cross product shape is required before any frame input is used.
function tangentFrame(nodes, info) {
  const lanes = new Set(); let names = null;
  for (let i = 0; i < nodes.length; i++) { const keys = info.keys[i]; if (!keys || info.impure[i] || keys.length !== 5) continue;
    const m = keys.map(k => frameInput.exec(k)); if (m.some(x => !x)) continue; const sem = [...new Set(m.map(x => x[1]))].sort(); if (sem.length !== 2) continue;
    const wKey = m.find(x => x[2] === 'w'); if (!wKey) continue; const n = wKey[1], t = sem.find(x => x !== n); const r = rng(i + 7); let lane = null;
    for (let trial = 0; trial < 24; trial++) { const v = new Map(); for (const s of [t, n]) for (const c of 'xyzw') v.set(`${s}0.${c}`, r() * 2 - 1); v.set(`${n}0.w`, r() < .5 ? -1 : 1);
      const get = k => v.get(k); const N = [...'xyz'].map(c => get(`${n}0.${c}`)), T = [...'xyz'].map(c => get(`${t}0.${c}`)), w = get(`${n}0.w`);
      const B = [N[1] * T[2] - N[2] * T[1], N[2] * T[0] - N[0] * T[2], N[0] * T[1] - N[1] * T[0]].map(x => x * w);
      const got = evaluate(nodes, i, get); const ok = [0, 1, 2].filter(k => near(got, B[k])); if (lane === null) { if (ok.length !== 1) { lane = -1; break; } lane = ok[0]; } else if (!ok.includes(lane)) { lane = -1; break; } }
    if (lane >= 0) { lanes.add(lane); names = { tangent: t, normal: n }; }
  }
  return lanes.size === 3 ? names : null;
}

// Affine override idiom: every use of member+12 scales a vector that member+{0,4,8} is then added to (v*w + xyz).
// The neutral assignment (0,0,0,1) leaves the vector unchanged, which is what a viewer without the override shows.
function affineOverride(nodes, member) {
  const key = n => nodes[n] && leafKey(nodes[n]); const w = `${member}+12`;
  // The compiler may distribute w into the vector's factors (x * (y * w) + o); the added operand then only has to be
  // a product that depends on w, not one with w as a direct factor.
  const scaled = nodes.map(() => false);
  for (let i = 0; i < nodes.length; i++) { const n = nodes[i]; if (key(i) === w) { scaled[i] = true; continue; } for (const k of ['a', 'b', 'condition']) if (n[k] !== undefined && scaled[n[k]]) scaled[i] = true; }
  let uses = 0;
  for (const n of nodes) for (const k of ['a', 'b']) { if (n[k] === undefined) continue; const lk = key(n[k]); if (!lk || !lk.startsWith(member + '+')) continue; uses++;
    if (lk === w) { if (n.op !== 'multiply') return false; continue; }
    if (!/\+(0|4|8)$/.test(lk) || n.op !== 'add') return false; const otherIndex = n[k === 'a' ? 'b' : 'a'], other = nodes[otherIndex];
    if (other?.op !== 'multiply' || !scaled[otherIndex]) return false; }
  return uses > 0;
}

// Analyse a translated program: leaf sets per node, purity (no material/texture), tangent frame and overrides.
export function engineAdapter(prog) {
  const nodes = prog.nodes, keys = new Array(nodes.length), impure = new Array(nodes.length).fill(false);
  for (let i = 0; i < nodes.length; i++) { const n = nodes[i]; const lk = leafKey(n);
    if (lk) { keys[i] = [lk]; continue; } if (n.op === 'constant') { keys[i] = []; continue; }
    if (n.op === 'material' || n.op === 'sample') { impure[i] = true; keys[i] = []; continue; }
    const s = new Set(); for (const k of K) if (n[k] !== undefined) { if (impure[n[k]]) impure[i] = true; keys[n[k]].forEach(x => s.add(x)); } keys[i] = [...s].sort(); }
  const info = { keys, impure };
  const frame = tangentFrame(nodes, info);
  const overrides = new Map(); const overrideMembers = new Set(); for (const n of nodes) if (n.op === 'engine' && n.at === 12 && n.buffer === 'View') overrideMembers.add(`View.${n.member}`);
  for (const m of overrideMembers) if (affineOverride(nodes, m)) overrides.set(m, [0, 0, 0, 1]);
  // Periodic engine scalars: a View scalar that only enters through frac(x) or frac(c*x) has a period; holding it at 0
  // shows one instant (a still frame) instead of the animation.
  const consumers = nodes.map(() => []); nodes.forEach((n, i) => K.forEach(k => n[k] !== undefined && consumers[n[k]].push(i)));
  const periodic = new Set();
  nodes.forEach((n, i) => { if (n.op !== 'engine' || n.buffer !== 'View' || !consumers[i].length) return;
    const ok = consumers[i].every(u => { const c = nodes[u]; if (c.op === 'frac') return true;
      if (c.op !== 'multiply') return false; const other = nodes[c.a === i ? c.b : c.a]; return other?.op === 'constant' && consumers[u].length > 0 && consumers[u].every(w => nodes[w].op === 'frac'); });
    if (ok) periodic.add(leafKey(n)); });
  const matched = new Map(), proof = new Map(), heldPeriodic = new Set(), timeLeaves = new Set();
  // Returns the viewer node for node i when an idiom covers it, else null.
  function match(i) {
    if (matched.has(i)) return matched.get(i); let out = null;
    const ks = keys[i];
    if (!impure[i] && ks.length) {
      for (const idiom of ENGINE_IDIOMS) { if (!idiom.accepts(ks)) continue; const r = rng(0x5eed + i); let lane = null;
        for (let trial = 0; trial < 32 && lane !== -1; trial++) { const v = idiom.sample(r, trial, ks); const get = k => v.has(k) ? v.get(k) : FAIL('adapter-sample-missing:' + k);
          let got; try { got = evaluate(nodes, i, get); } catch { lane = -1; break; } const want = idiom.reference(get, ks);
          const ok = want.map((x, k) => near(got, x) ? k : -1).filter(k => k >= 0);
          if (lane === null) lane = ok.length === 1 ? ok[0] : (ok.length > 1 ? ok : -1); else if (Array.isArray(lane)) { lane = lane.filter(k => ok.includes(k)); if (lane.length === 1) lane = lane[0]; else if (!lane.length) lane = -1; } else if (!ok.includes(lane)) lane = -1; }
        if (Array.isArray(lane)) lane = -1;
        if (lane !== -1 && lane !== null) { out = idiom.replace(lane); proof.set(idiom.id, (proof.get(idiom.id) ?? 0) + 1); break; } }
    }
    matched.set(i, out); return out;
  }
  // Single leaves that map directly (tangent frame interpolants, neutral overrides).
  function leaf(n) {
    const lk = leafKey(n);
    if (n.op === 'input') { const m = frameInput.exec(lk); if (!m) return null; if (!frame) FAIL('engine-tangent-frame-unverified');
      const c = 'xyzw'.indexOf(m[2]);
      if (m[1] === frame.normal) return c === 3 ? { op: 'tangent-sign' } : { op: 'world-normal', component: c };
      if (m[1] === frame.tangent && c < 3) return { op: 'world-tangent', component: c }; FAIL('engine-tangent-frame-lane:' + lk); }
    if (n.op === 'engine') { const m = /^(View\.View_\w+)\+(\d+)$/.exec(lk); if (m && overrides.has(m[1])) return { op: 'constant', value: overrides.get(m[1])[+m[2] / 4] }; }
    if (n.op === 'engine' && periodic.has(lk)) { heldPeriodic.add(lk); return { op: 'constant', value: 0 }; }
    // Game time in seconds (any other use than the periodic still frame above): the viewer's elapsed seconds; only the
    // starting phase differs from the game.
    if (n.op === 'engine' && lk === VIEW + 'GameTime+0') { timeLeaves.add(lk); return { op: 'time' }; }
    return null;
  }
  const switches = screenPassSwitches(nodes, info);
  // Partial evaluation with the accepted switches off (0): number when node i is decided by switches and constants.
  const usesSwitch = new Array(nodes.length).fill(false), foldMemo = new Map();
  for (let i = 0; i < nodes.length; i++) { const n = nodes[i]; usesSwitch[i] = n.op === 'engine' ? switches.has(leafKey(n)) : K.some(k => n[k] !== undefined && usesSwitch[n[k]]); }
  function fold(i) {
    if (!usesSwitch[i]) return nodes[i].op === 'constant' ? nodes[i].value : null; if (foldMemo.has(i)) return foldMemo.get(i);
    const n = nodes[i], f = k => fold(n[k]); let r = null;
    if (n.op === 'engine') r = 0;
    else if (n.op === 'select') { const c = f('condition'); if (c !== null) r = c !== 0 ? f('a') : f('b'); }
    else if (n.op === 'multiply') { const a = f('a'), b = f('b'); r = a === 0 || b === 0 ? 0 : a !== null && b !== null ? a * b : null; }
    else if (n.op === 'compare') { const a = f('a'), b = f('b'); if (a !== null && b !== null) r = COMPARE[n.operator](a, b) ? 1 : 0; }
    else if (OPS[n.op]) { const a = f('a'), b = n.b !== undefined ? f('b') : 0; if (a !== null && b !== null) r = n.b !== undefined ? OPS[n.op](a, b) : OPS[n.op](a); }
    foldMemo.set(i, r); return r;
  }
  return { match, leaf, fold: i => usesSwitch[i] ? fold(i) : null, frame, overrides: [...overrides.keys()], proof: () => ({ idioms: Object.fromEntries(proof), tangentFrame: frame, neutralOverrides: [...overrides.keys()], screenPassSwitchesOff: [...switches], periodicHeldAtZero: [...heldPeriodic], ...(timeLeaves.size ? { viewerTime: [...timeLeaves] } : {}) }) };
}

// Screen-pass switches: a View scalar used only in comparisons with 0, where every select it decides takes, when the
// switch is on, an arm built from engine/screen values only (no material constant or texture), e.g. a constant 1, or an
// arm that depends on the screen pixel position (SV_Position.xy, e.g. a pixel parity mixed into the value) while the
// off arm does not. Such an arm defers the surface value to a later screen pass the viewer does not have, so the
// switch is held off (0) and the surface arm is kept. Anything else about the leaf leaves it unresolved.
function screenPassSwitches(nodes, info) {
  const users = nodes.map(() => []); nodes.forEach((n, i) => K.forEach(k => n[k] !== undefined && users[n[k]].push(i)));
  const isZero = i => nodes[i].op === 'constant' && nodes[i].value === 0;
  // Screen-pixel parity: X - floor(X*0.5)*2 (dxil-program's exact low-bit form) with X depending on SV_Position.xy.
  const isConst = (i, v) => nodes[i]?.op === 'constant' && nodes[i].value === v;
  const parity = new Array(nodes.length).fill(false);
  nodes.forEach((n, i) => { let own = false;
    if (n.op === 'subtract') { const m = nodes[n.b]; if (m?.op === 'multiply' && isConst(m.b, 2) && nodes[m.a]?.op === 'floor') { const h = nodes[nodes[m.a].a]; own = h?.op === 'multiply' && h.a === n.a && isConst(h.b, .5) && info.keys[n.a].some(k => /^SV_Position0\.[xy]$/.test(k)); } }
    parity[i] = own || K.some(k => n[k] !== undefined && parity[n[k]]); });
  const candidates = new Set();
  nodes.forEach((n, i) => { if (n.op !== 'engine' || n.buffer !== 'View' || !users[i].length) return;
    if (users[i].every(u => nodes[u].op === 'compare' && ['gt', 'ne', 'lt', 'eq', 'ge', 'le'].includes(nodes[u].operator) && (isZero(nodes[u].a) || isZero(nodes[u].b)))) candidates.add(leafKey(n)); });
  const accepted = new Set();
  for (const key of candidates) {
    const r = rng(0x5717); let decided = 0, ok = true;
    const selects = nodes.map((n, i) => i).filter(i => nodes[i].op === 'select' && info.keys[nodes[i].condition].includes(key));
    for (const s of selects) { const cond = nodes[s].condition;
      // Odd trials hold the other candidate switches on (switches combined with AND), even trials hold them off.
      for (let trial = 0; trial < 32 && ok; trial++) { const values = new Map(); const env = on => k => { if (candidates.has(k)) return k === key ? (on ? 1 : 0) : trial % 2; if (!values.has(k)) values.set(k, /&\d+$|SV_IsFrontFace/.test(k) ? (r() < .5 ? 0 : 1) : r() * 2 - 1); return values.get(k); };
        let c0, c1; try { c0 = evaluate(nodes, cond, env(false)) !== 0; c1 = evaluate(nodes, cond, env(true)) !== 0; } catch { ok = false; break; }
        if (c0 === c1) continue; decided++; const armOn = c1 ? nodes[s].a : nodes[s].b, armOff = c1 ? nodes[s].b : nodes[s].a;
        if (info.impure[armOn] && !(parity[armOn] && !parity[armOff])) ok = false; }
      if (!ok) break; }
    if (ok && decided > 0) accepted.add(key);
  }
  return accepted;
}
