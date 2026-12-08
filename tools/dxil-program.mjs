// DXIL (dxc disassembly text) -> data-only scalar program (runtime surface DAG v2 candidate).
// Engine/game independent: only the shader's own reflection (resource and cbuffer member names, signatures)
// and its instructions are read. Leaves are classified, never guessed:
//   material   Material cbuffer slot (byte offset)         -> value supplied by the caller (evaluated preshader)
//   texture    sample/sampleBias/sampleLevel of a named SRV -> {resource, channel, u, v}
//   input      pixel input element (semantic + index + component)
//   engine     any other cbuffer member, by reflected name (+ byte offset inside the member)
//   constant   literal
// Control flow: blocks are flattened into selects; a phi becomes a select on the branch condition of the
// block that dominates it, only for the common if/else diamond shape. Anything else throws (caller reports).
const FAIL = message => { throw Error(message); };

export function parseDxil(text) {
  text = text.split('\r').join('');
  const start = text.search(/^define void @\w+\(\) \{/m); if (start < 0) FAIL('dxil-entry-missing');
  const header = text.slice(0, start), body = text.slice(start);
  const classOf = { cbuffer: 'cbv', sampler: 'sampler', texture: 'srv', UAV: 'uav' };
  const resources = new Map();
  for (const m of header.matchAll(/^; (\S+)\s+(cbuffer|sampler|texture|UAV)\s+(\S+)\s+(\S+)\s+\S+\s+([a-z]+)(\d+)(?:,space(\d+))?\s+(\d+)$/gm))
    resources.set(`${classOf[m[2]]}:${m[6]}:${m[7] ?? 0}`, { name: m[1], kind: classOf[m[2]], format: m[3], dimension: m[4] });
  const members = new Map(); let cb = null;
  for (const line of header.split('\n')) {
    let m = /^; cbuffer (\S+)/.exec(line); if (m) { cb = m[1]; members.set(cb, []); continue; }
    m = /^;\s+(?:row_major |column_major )?(\S+) (\S+?);?\s*; Offset:\s+(\d+)/.exec(line); if (m && cb) members.get(cb).push({ type: m[1], name: m[2].replace(/\[.*$/, ''), offset: +m[3] });
    if (/^; \}/.test(line)) cb = null;
  }
  const signature = section => { const out = []; const s = header.indexOf(section); if (s < 0) return out; const e = header.indexOf(';\n;\n', s);
    for (const m of header.slice(s, e < 0 ? undefined : e).matchAll(/^; (\w+)\s+(\d+)\s+([xyzw ]{1,4}|N\/A)\s+(\d+|\w+)\s+(\w+)\s+(float|uint|int)/gm)) out.push({ semantic: m[1], index: +m[2], mask: m[3].trim(), register: m[4], sysValue: m[5] });
    return out; };
  let inputs = signature('; Input signature:'), outputs = signature('; Output signature:');
  // Element ids used by loadInput/storeOutput come from the signature metadata (id order, multi-row elements),
  // not from the register-ordered comment table: !{i32 id, !"NAME", i8 type, i8 sysvalue, !{indices}, ...}.
  const meta = new Map(); for (const m of text.matchAll(/^(![0-9]+) = !\{(.*)\}$/gm)) meta.set(m[1], m[2]);
  const elements = []; for (const [, v] of meta) { const m = /^i32 (\d+), !"(\w+)", i8 \d+, i8 (\d+), (![0-9]+), i8 \d+, i32 (\d+), i8 (\d+), i32 (-?\d+), i8 (-?\d+)/.exec(v); if (m) elements.push({ id: +m[1], semantic: m[2], sysValue: +m[3], indices: (meta.get(m[4]) ?? '').match(/i32 (\d+)/g)?.map(x => +x.slice(4)) ?? [0], rows: +m[5], cols: +m[6] }); }
  const groups = []; for (const e of elements) { if (e.id === 0) groups.push([]); groups.at(-1)?.push(e); }
  if (groups.length >= 2) { const toTable = g => g.map(e => ({ semantic: e.semantic, index: e.indices[0], indices: e.indices, rows: e.rows, cols: e.cols })); inputs = toTable(groups[0]); outputs = toTable(groups[1]); }
  const blocks = []; let current = { label: '0', lines: [] }; blocks.push(current);
  for (const raw of body.split('\n').slice(1)) {
    // Drop the trailing comment and instruction metadata attachments (", !dx.precise !12").
    const line = raw.replace(/\s+;.*$/, '').replace(/(, ![\w.]+ ![0-9]+)+$/, '').trimEnd(); if (!line.trim()) continue; if (line === '}') break;
    const label = /^(\d+):/.exec(line) ?? /^; <label>:(\d+)/.exec(raw); if (label) { current = { label: label[1], lines: [] }; blocks.push(current); continue; }
    current.lines.push(line.trim());
  }
  return { resources, members, inputs, outputs, blocks };
}

const UNARY = { 6: 'absolute', 7: 'saturate', 12: 'cos', 13: 'sin', 21: 'exp2', 22: 'frac', 23: 'log2', 24: 'sqrt', 25: 'rsqrt', 26: 'round', 27: 'floor', 28: 'ceil', 29: 'truncate' };
const BINARY = { 35: 'maximum', 36: 'minimum' };
const FCMP = { olt: 'lt', ult: 'lt', ole: 'le', ule: 'le', ogt: 'gt', ugt: 'gt', oge: 'ge', uge: 'ge', oeq: 'eq', ueq: 'eq', one: 'ne', une: 'ne' };
function literal(text) {
  text = text.replace(/^(float|half|double|i32|i1|i16) /, '').trim();
  if (/^0x[0-9A-F]+$/i.test(text)) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(text)); return b.readDoubleBE(0); }
  if (text === 'true') return 1; if (text === 'false') return 0; if (text === 'undef') return null;
  const n = Number(text); return Number.isFinite(n) ? n : undefined;
}

// Build expression nodes for the values written to the requested outputs and/or discard conditions.
// options.outputs: ['SV_Target3.x', ...]; options.discard: true. Returns {nodes, roots, leaves}.
export function dxilProgram(parsed, { outputs = [], discard = false, maxNodes = 8192 } = {}) {
  const defs = new Map(), blockOf = new Map(), branches = new Map(), stores = [], discards = [];
  for (const block of parsed.blocks) for (const line of block.lines) {
    let m = /^(%[\w.]+) = (.*)$/.exec(line); if (m) { defs.set(m[1], m[2]); blockOf.set(m[1], block.label); continue; }
    m = /^br i1 (%[\w.]+|true|false), label %(\d+), label %(\d+)$/.exec(line); if (m) { branches.set(block.label, { cond: m[1], yes: m[2], no: m[3] }); continue; }
    m = /^br label %(\d+)$/.exec(line); if (m) { branches.set(block.label, { next: m[1] }); continue; }
    m = /^call void @dx\.op\.storeOutput\.f32\(i32 5, i32 (\d+), i32 (\d+), i8 (\d+), float ([^)]+)\)$/.exec(line);
    if (m) { const out = parsed.outputs[+m[1]]; stores.push({ key: `${out?.semantic ?? 'sig' + m[1]}${out ? (out.indices?.[+m[2]] ?? out.index + +m[2]) : ''}.${'xyzw'[+m[3]]}`, value: m[4].trim(), block: block.label }); continue; }
    m = /^call void @dx\.op\.discard\(i32 82, i1 ([^)]+)\)$/.exec(line); if (m) discards.push({ cond: m[1].trim(), block: block.label });
  }
  const nodes = [], memo = new Map(), activeValues = new Set(), leaves = { material: new Set(), textures: new Map(), inputs: new Set(), engine: new Map() };
  const add = node => { const key = JSON.stringify(node); if (memo.has(key)) return memo.get(key); if (nodes.length >= maxNodes) FAIL('dxil-node-budget'); nodes.push(node); memo.set(key, nodes.length - 1); return nodes.length - 1; };
  const constant = v => add({ op: 'constant', value: v });
  const handles = h => { const d = defs.get(h) ?? FAIL('dxil-handle-undefined');
    let m = /createHandleFromBinding\(i32 217, %dx\.types\.ResBind (?:\{ i32 (\d+), i32 \d+, i32 (\d+), i8 (\d+) \}|zeroinitializer), i32 (\d+)/.exec(d);
    if (m) { const kind = ['srv', 'uav', 'cbv', 'sampler'][+(m[3] ?? 0)]; return parsed.resources.get(`${kind}:${m[4] ?? m[1] ?? 0}:${m[2] ?? 0}`) ?? FAIL('dxil-resource-unknown'); }
    m = /annotateHandle\(i32 216, %dx\.types\.Handle (%[\w.]+)/.exec(d); if (m) return handles(m[1]);
    FAIL('dxil-handle-form-unsupported'); };
  const member = (cb, offset) => { const list = parsed.members.get(cb) ?? []; let best = null; for (const x of list) if (x.offset <= offset && (!best || x.offset >= best.offset)) best = x; return best ? { name: best.name, type: best.type, at: offset - best.offset } : null; };
  // Block predicate as an expression (conjunction of branch decisions from entry), for if/else diamonds.
  const preds = new Map(); for (const [from, br] of branches) for (const to of br.next ? [br.next] : [br.yes, br.no]) (preds.get(to) ?? preds.set(to, []).get(to)).push(from);
  // `mul i32 PRIM, STRIDE` optionally `+ SLOT`, PRIM loaded from a PRIMITIVE_ID-like input or a constant row 0.
  function primitiveIndex(text) {
    const name = text.trim(); let slot = 0, base = name, d = defs.get(base);
    const add1 = d && /^add i32 (%[\w.]+), (\d+)$/.exec(d); if (add1) { slot = +add1[2]; base = add1[1]; d = defs.get(base); }
    const mul = d && /^mul i32 (%[\w.]+), (\d+)$/.exec(d); if (!mul) { if (literal(name) === 0) return { stride: 0, slot: 0 }; FAIL('dxil-primitive-index-form'); }
    const id = defs.get(mul[1]) ?? ''; if (!/^call i32 @dx\.op\.loadInput\.i32\(i32 4, i32 \d+/.test(id)) FAIL('dxil-primitive-index-source');
    const element = parsed.inputs[+/i32 4, i32 (\d+)/.exec(id)[1]]; if (!/PRIMITIVE_ID/.test(element?.semantic ?? '')) FAIL('dxil-primitive-index-semantic');
    return { stride: +mul[2], slot };
  }
  function value(text, depth = 0) {
    if (depth > 4000) FAIL('dxil-depth');
    const lit = literal(text); if (lit === null) FAIL('dxil-undef-used'); if (lit !== undefined) return constant(lit);
    const name = text.replace(/^(float|half|i32|i1|i16) /, '').trim(); const d = defs.get(name); if (d === undefined) FAIL('dxil-value-undefined:' + name);
    const memoKey = 'v:' + name; if (memo.has(memoKey)) return memo.get(memoKey);
    if (activeValues.has(name)) FAIL('dxil-ssa-cycle:' + name);
    activeValues.add(name);
    try { const id = build(d, depth, name); memo.set(memoKey, id); return id; }
    finally { activeValues.delete(name); }
  }
  function build(d, depth, name) {
    const v = t => value(t, depth + 1); let m;
    if ((m = /^extractvalue %dx\.types\.(ResRet|CBufRet)\.\w+ (%[\w.]+), (\d+)$/.exec(d))) {
      const src = defs.get(m[2]) ?? FAIL('dxil-aggregate-undefined'), lane = +m[3];
      let s = /@dx\.op\.(sample|sampleBias|sampleLevel|sampleGrad)\.f32\(i32 \d+, %dx\.types\.Handle (%[\w.]+), %dx\.types\.Handle (%[\w.]+), float ([^,]+), float ([^,]+), float ([^,]+), float ([^,]+), i32 [^,]+, i32 [^,]+, i32 [^,]+, (?:float ([^,)]+))?/.exec(src);
      if (s) { const r = handles(s[2]); let key = r.name;
        // Literal slices name a layer directly. Keep nonliteral slices in the IR for resolution with material uniforms.
        let slice;
        if (r.dimension === '2darray') {
          const index = literal(s[6]);
          if (Number.isSafeInteger(index) && index >= 0) key = r.name + '#' + index;
          else slice = v(s[6]);
        }
        else if (r.dimension !== '2d') FAIL('dxil-texture-dimension:' + r.dimension);
        leaves.textures.set(key, r);
        return add({ op: 'sample', resource: key, channel: lane, u: v(s[4]), v: v(s[5]), ...(slice === undefined ? {} : { slice }), ...(s[1] === 'sampleBias' ? { bias: v(s[8]) } : {}), ...(s[1] === 'sampleLevel' ? { level: v(s[8]) } : {}) }); }
      s = /@dx\.op\.cbufferLoadLegacy\.(f32|i32)\(i32 59, %dx\.types\.Handle (%[\w.]+), i32 ([^)]+)\)$/.exec(src);
      if (s) { const r = handles(s[2]), row = literal(s[3]); if (!Number.isInteger(row)) FAIL('dxil-cbuffer-dynamic-index'); if (s[1] !== 'f32') FAIL('dxil-cbuffer-integer-load');
        const offset = row * 16 + lane * 4, cbName = r.name.replace(/^UniformBufferConstants_/, '');
        if (cbName === 'Material') { leaves.material.add(offset); return add({ op: 'material', offset }); }
        const mem = member(r.name, offset) ?? FAIL('dxil-cbuffer-member-unknown'); const key = `${cbName}.${mem.name}+${mem.at}`; leaves.engine.set(key, { buffer: cbName, ...mem });
        return add({ op: 'engine', buffer: cbName, member: mem.name, at: mem.at }); }
      // Per-primitive scene data (structured float4 records indexed by primitive id): an engine leaf named by the
      // record stride and the float4 slot, e.g. GPUScenePrimitive[41].float4[19].y. Only `primitive * stride + slot`.
      s = /@dx\.op\.rawBufferLoad\.f32\(i32 139, %dx\.types\.Handle (%[\w.]+), i32 ([^,]+), i32 0, i8 15, i32 4\)$/.exec(src);
      if (s) { const r = handles(s[1]); const index = primitiveIndex(s[2]); const key = `${r.name}[${index.stride}].float4[${index.slot}].${'xyzw'[lane]}`; leaves.engine.set(key, { buffer: r.name, member: `float4[${index.slot}]`, at: lane * 4, stride: index.stride });
        return add({ op: 'engine', buffer: r.name, member: `float4[${index.slot}]`, at: lane * 4, stride: index.stride }); }
      // Integer-addressed engine texture fetch (e.g. a noise texture indexed by pixel position): an engine leaf.
      s = /@dx\.op\.textureLoad\.f32\(i32 66, %dx\.types\.Handle (%[\w.]+),/.exec(src);
      if (s) { const r = handles(s[1]); if (/^Material_/.test(r.name)) FAIL('dxil-material-texture-load-unsupported'); const key = `${r.name}.load.${'xyzw'[lane]}`; leaves.engine.set(key, { buffer: r.name, member: 'textureLoad', at: lane * 4 }); return add({ op: 'engine', buffer: r.name, member: 'textureLoad', at: lane * 4 }); }
      FAIL('dxil-aggregate-source-unsupported:' + (src.match(/@dx\.op\.(\w+)/)?.[1] ?? src.split(' ')[0]));
    }
    if ((m = /^call float @dx\.op\.loadInput\.f32\(i32 4, i32 (\d+), i32 (\d+), i8 (\d+), i32 [^)]+\)$/.exec(d))) {
      const sig = parsed.inputs[+m[1]] ?? FAIL('dxil-input-unknown'); const semanticIndex = sig.indices?.[+m[2]] ?? (sig.index + +m[2]); const key = `${sig.semantic}${semanticIndex}.${'xyzw'[+m[3]]}`; leaves.inputs.add(key);
      return add({ op: 'input', semantic: sig.semantic, index: semanticIndex, component: +m[3] }); }
    if ((m = /^f(add|sub|mul|div) (?:fast |reassoc |nnan |ninf |nsz |arcp |contract |afn )*float ([^,]+), (.+)$/.exec(d))) return add({ op: { add: 'add', sub: 'subtract', mul: 'multiply', div: 'divide' }[m[1]], a: v(m[2]), b: v(m[3]) });
    if ((m = /^call float @dx\.op\.unary\.f32\(i32 (\d+), float ([^)]+)\)$/.exec(d))) { const op = UNARY[m[1]] ?? FAIL('dxil-unary-unsupported:' + m[1]); return add({ op, a: v(m[2]) }); }
    if ((m = /^call float @dx\.op\.binary\.f32\(i32 (\d+), float ([^,]+), float ([^)]+)\)$/.exec(d))) { const op = BINARY[m[1]] ?? FAIL('dxil-binary-unsupported:' + m[1]); return add({ op, a: v(m[2]), b: v(m[3]) }); }
    if ((m = /^call float @dx\.op\.tertiary\.f32\(i32 46, float ([^,]+), float ([^,]+), float ([^)]+)\)$/.exec(d))) return add({ op: 'add', a: add({ op: 'multiply', a: v(m[1]), b: v(m[2]) }), b: v(m[3]) });
    if ((m = /^call float @dx\.op\.dot(2|3|4)\.f32\(i32 \d+, (.+)\)$/.exec(d))) { const n = +m[1], args = m[2].split(/,\s*/).map(s => s.trim()); if (args.length !== 2 * n) FAIL('dxil-dot-arity');
      let sum = null; for (let i = 0; i < n; i++) { const p = add({ op: 'multiply', a: v(args[i]), b: v(args[n + i]) }); sum = sum === null ? p : add({ op: 'add', a: sum, b: p }); } return sum; }
    if ((m = /^fcmp (?:fast |reassoc |nnan |ninf |nsz |arcp |contract |afn )*(\w+) float ([^,]+), (.+)$/.exec(d))) { const operator = FCMP[m[1]] ?? FAIL('dxil-fcmp-unsupported:' + m[1]); return add({ op: 'compare', operator, a: v(m[2]), b: v(m[3]) }); }
    if ((m = /^select i1 ([^,]+), float ([^,]+), float (.+)$/.exec(d))) return add({ op: 'select', condition: v(m[1]), a: v(m[2]), b: v(m[3]) });
    if ((m = /^icmp eq i32 (%[\w.]+), 0$/.exec(d))) return add({ op: 'subtract', a: constant(1), b: build(`icmp ne i32 ${m[1]}, 0`, depth + 1) });
    // Bit test of an engine word: icmp ne (and (bitcast float X to i32), MASK), 0 -> engine flag leaf.
    if ((m = /^icmp ne i32 (%[\w.]+), 0$/.exec(d))) {
      const a = /^and i32 (%[\w.]+), (\d+)$/.exec(defs.get(m[1]) ?? ''), c = a && /^bitcast float (%[\w.]+) to i32$/.exec(defs.get(a[1]) ?? '');
      const input = /^call i32 @dx\.op\.loadInput\.i32\(i32 4, i32 (\d+), i32 0, i8 0,/.exec(defs.get(m[1]) ?? '');
      if (input) { const sig = parsed.inputs[+input[1]] ?? FAIL('dxil-input-unknown'); if (sig.semantic !== 'SV_IsFrontFace') FAIL('dxil-integer-input-unsupported:' + sig.semantic); leaves.inputs.add('SV_IsFrontFace'); return add({ op: 'input', semantic: 'SV_IsFrontFace', index: 0, component: 0 }); }
      // Low bit of a sum of non-negative integers converted from floats (e.g. a screen-pixel checkerboard):
      // (X & 1) != 0  ->  X - 2*floor(X/2), exact for the integer sum X.
      if (a && a[2] === '1' && !c) { const sum = intSum(a[1], depth + 1);
        return add({ op: 'subtract', a: sum, b: add({ op: 'multiply', a: add({ op: 'floor', a: add({ op: 'multiply', a: sum, b: constant(.5) }) }), b: constant(2) }) }); }
      if (!c) FAIL('dxil-integer-test-unsupported:' + (defs.get(m[1]) ?? '').slice(0, 60) + ' <- ' + (defs.get(a?.[1] ?? '') ?? '').slice(0, 80));
      const word = nodes[value(c[1], depth + 1)]; if (word.op !== 'engine') FAIL('dxil-bit-test-non-engine');
      const key = `${word.buffer}.${word.member}+${word.at}&${a[2]}`; leaves.engine.set(key, { buffer: word.buffer, member: word.member, at: word.at, mask: +a[2] });
      return add({ op: 'engineFlag', buffer: word.buffer, member: word.member, at: word.at, mask: +a[2] }); }
    // Integer packing chains, translated only where the rewrite is exact:
    //   fptoui float X -> truncate(X) (callers feed rounded, clamped values);  shl i32 A, K -> A * 2^K;
    //   or i32 (shl A, K), C with 0 <= C < 2^K -> A*2^K + C (disjoint bits);  uitofp/sitofp i32 A -> A.
    if ((m = /^fptoui float ([^ ]+) to i32$/.exec(d))) return add({ op: 'truncate', a: v(m[1]) });
    if ((m = /^shl i32 (%[\w.]+), (\d+)$/.exec(d))) { if (+m[2] > 24) FAIL('dxil-shift-range'); return add({ op: 'multiply', a: v(m[1]), b: constant(2 ** +m[2]) }); }
    if ((m = /^or i32 (%[\w.]+), (\d+)$/.exec(d))) { const s = /^shl i32 %[\w.]+, (\d+)$/.exec(defs.get(m[1]) ?? ''); if (!s || +m[2] >= 2 ** +s[1]) FAIL('dxil-or-bits-overlap'); return add({ op: 'add', a: v(m[1]), b: constant(+m[2]) }); }
    if ((m = /^(?:uitofp|zext) i1 ([^ ]+) to (?:float|i32)$/.exec(d))) return v(m[1]); // boolean -> 0/1
    if ((m = /^uitofp i32 (%[\w.]+) to float$/.exec(d))) { const src = defs.get(m[1]) ?? ''; if (!/^(or|shl|fptoui) /.test(src)) FAIL('dxil-int-to-float-source'); return v(m[1]); }
    if ((m = /^(and|or) i1 ([^,]+), (.+)$/.exec(d))) { const a = v(m[2]), b = v(m[3]); return m[1] === 'and' ? add({ op: 'multiply', a, b }) : add({ op: 'maximum', a, b }); }
    if ((m = /^xor i1 ([^,]+), true$/.exec(d))) return add({ op: 'subtract', a: constant(1), b: v(m[1]) });
    if ((m = /^phi float (.+)$/.exec(d))) return phi(m[1], depth, blockOf.get(name));
    FAIL('dxil-instruction-unsupported:' + d.slice(0, 80));
  }
  // Integer sum tree whose leaves are fptoui conversions (each truncate(x), x >= 0 by the callers' construction).
  function intSum(name, depth) {
    const d = defs.get(name) ?? FAIL('dxil-value-undefined:' + name); let m;
    if ((m = /^add (?:nsw |nuw )*i32 (%[\w.]+), (%[\w.]+)$/.exec(d))) return add({ op: 'add', a: intSum(m[1], depth + 1), b: intSum(m[2], depth + 1) });
    if ((m = /^fptoui float ([^ ]+) to i32$/.exec(d))) return add({ op: 'truncate', a: value(m[1], depth + 1) });
    FAIL('dxil-integer-sum-unsupported:' + d.slice(0, 60));
  }
  // if/else diamond: phi [a, %A], [b, %B] where A and B are the two arms (or the head) of one conditional branch.
  function phi(list, depth, block) {
    const arms = [...list.matchAll(/\[ ([^,]+), %(\d+) \]/g)].map(x => ({ value: x[1].trim(), from: x[2], to: block })); if (arms.length !== 2) return pathPhi(arms, depth);
    const origin = label => { let at = label, guard = 0; while (guard++ < 64) { const p = preds.get(at) ?? []; const head = p.find(x => branches.get(x)?.cond); if (head) return { head, via: at }; if (p.length !== 1) return { head: null, via: at }; at = p[0]; } return { head: null }; };
    for (const head of new Set([...branches.keys()].filter(k => branches.get(k).cond))) {
      const br = branches.get(head), reach = (from, to) => { let at = from, guard = 0; while (at && guard++ < 64) { if (at === to) return true; const b = branches.get(at); if (!b?.next) return false; at = b.next; } return false; };
      const side = arm => arm.from === head ? 'head' : reach(br.yes, arm.from) ? 'yes' : reach(br.no, arm.from) ? 'no' : null;
      const s = arms.map(side); if (s.includes(null)) continue;
      const yes = arms[s.indexOf('yes')] ?? arms[s.indexOf('head')], no = arms[s.indexOf('no')] ?? arms[s.indexOf('head')];
      if (!yes || !no || yes === no) continue;
      return add({ op: 'select', condition: value(br.cond, depth + 1), a: value(yes.value, depth + 1), b: value(no.value, depth + 1) });
    }
    return pathPhi(arms, depth);
  }
  // Any other phi in a loop-free CFG: each arm is taken exactly when control flows along the edge from its predecessor,
  // so phi = select(edge1, v1, select(edge2, v2, ... vN)). Conditions are taken relative to the merge block's immediate
  // dominator D (every path to the merge passes D, so reaching D is given): reach(D) = true, reach(b) = OR of incoming
  // edges, edge = reach(pred) AND branch decision. Loops are rejected.
  const labels = parsed.blocks.map(b => b.label);
  let doms = null;
  function dominators() {
    if (doms) return doms; doms = new Map(labels.map(l => [l, l === '0' ? new Set(['0']) : new Set(labels)]));
    for (let changed = true, guard = 0; changed; guard++) { if (guard > labels.length + 2) FAIL('dxil-cfg-dominators'); changed = false;
      for (const l of labels) { if (l === '0') continue; const p = preds.get(l) ?? []; if (!p.length) continue;
        const next = new Set([...doms.get(p[0])].filter(x => p.every(q => doms.get(q).has(x)))); next.add(l);
        if (next.size !== doms.get(l).size) { doms.set(l, next); changed = true; } } }
    return doms; }
  const idom = label => { const d = dominators().get(label); let best = null; for (const x of d) if (x !== label && (!best || doms.get(x).size > doms.get(best).size)) best = x; return best ?? FAIL('dxil-cfg-idom'); };
  const reachMemo = new Map(), visiting = new Set();
  function reach(label, root, depth) {
    if (label === root) return constant(1); const key = root + ':' + label; if (reachMemo.has(key)) return reachMemo.get(key);
    if (visiting.has(key)) FAIL('dxil-cfg-loop'); visiting.add(key);
    const p = preds.get(label) ?? []; if (!p.length) FAIL('dxil-cfg-unreachable-block');
    let out = null; for (const from of p) { const e = edge(from, label, root, depth); out = out === null ? e : add({ op: 'maximum', a: out, b: e }); }
    visiting.delete(key); reachMemo.set(key, out); return out;
  }
  function edge(from, to, root, depth) {
    const br = branches.get(from) ?? FAIL('dxil-cfg-edge-missing'), r = reach(from, root, depth);
    if (br.next) return r;
    if (br.yes === br.no) return r;
    const c = value(br.cond, depth + 1), taken = to === br.yes ? c : add({ op: 'subtract', a: constant(1), b: c });
    return r === constant(1) ? taken : add({ op: 'multiply', a: r, b: taken });
  }
  function pathPhi(arms, depth) {
    if (arms.length < 2) FAIL('dxil-phi-arity');
    const root = idom(arms[0].to);
    // Arms sharing a value collapse; the last distinct value is the fallback of the select chain.
    let out = value(arms.at(-1).value, depth + 1);
    for (const arm of arms.slice(0, -1).reverse()) { const v = value(arm.value, depth + 1); if (v === out) continue; out = add({ op: 'select', condition: edge(arm.from, arm.to, root, depth), a: v, b: out }); }
    return out;
  }
  const roots = {};
  for (const key of outputs) { const s = stores.filter(x => x.key === key); if (s.length !== 1) FAIL('dxil-output-store-count:' + key + ':' + s.length); roots[key] = value(s[0].value); }
  if (discard) roots.discard = discards.map(d => ({ condition: value(d.cond), block: d.block }));
  return { nodes, roots, leaves: { material: [...leaves.material].sort((a, b) => a - b), textures: [...leaves.textures.keys()], inputs: [...leaves.inputs].sort(), engine: [...leaves.engine.keys()].sort() } };
}
