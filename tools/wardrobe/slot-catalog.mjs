// Wardrobe slot catalog (docs/wardrobe-design.md, W1). Game-independent core: a declarative provider config names
// the data tables and fields; this module turns table rows into bases, presets, slots and items. No game, table or
// row names are coded here (checked by tests/wardrobe-isolation.test.mjs).
//
// Row input: { [rowName]: { [field]: value } } with plain values (see readResearchRows for the research dump format).

// Field path: 'A.B.C' walks plain objects; a missing step gives undefined.
export function pick(value, path) {
  for (const step of path.split('.')) { if (value === null || value === undefined) return undefined; value = value[step]; }
  return value;
}

// Soft object path value ({AssetPathName} or a string) -> '/Game/X.X' or null for empty / None.
export function assetPath(value) {
  const text = typeof value === 'string' ? value : value?.AssetPathName;
  return typeof text === 'string' && text && text !== 'None' ? text : null;
}

// First non-empty asset path among one path or a list of fallback paths.
function firstAsset(value, paths) { for (const p of [].concat(paths)) { const a = assetPath(pick(value, p)); if (a) return a; } return null; }

const nameValue = v => (typeof v === 'string' && v && v !== 'None' ? v : null);

// Research tool rows.json: { row: [ {Name, Tag}, ... ] } -> { row: { Name: Tag } }.
export function readResearchRows(json) {
  const rows = {};
  for (const [key, props] of Object.entries(json)) {
    if (!Array.isArray(props)) throw Error('Unexpected research row shape: ' + key);
    rows[key] = Object.fromEntries(props.map(p => [p.Name, p.Tag]));
  }
  return rows;
}

function mapValue(map, value, what) {
  if (!map) return value ?? null;
  if (value === undefined || value === null) return null;
  if (!Object.hasOwn(map, value)) throw Error(`Unmapped ${what}: ${value}`);
  return map[value];
}

function groupOf(config, rowName) {
  for (const g of config.rowGroups ?? []) if (new RegExp(g.pattern).test(rowName)) return g.group;
  return config.defaultGroup ?? null;
}

// Build the catalog. `tables` maps table ids used by the config to row objects.
export function buildSlotCatalog(config, tables) {
  const table = id => tables[id] ?? (() => { throw Error('Missing table: ' + id); })();
  const issues = [];
  const gender = (value, what) => mapValue(config.genders, value, what + ' gender');
  const bodySpec = config.bodyPresets;
  const bodyProfile = key => Object.hasOwn(bodySpec?.profiles ?? {}, key) ? bodySpec.profiles[key] : null;
  const rigFamily = config.rigFamilies?.base;
  const restrictedParts = config.rigFamilies?.restrictedParts ?? [];

  // Items: single (one slot per row) and set (rows whose array field fills several slots).
  const items = [];
  const itemIndex = new Map();
  for (const source of config.itemTables) {
    const rows = table(source.table);
    for (const [rowName, row] of Object.entries(rows)) {
      const base = { id: source.table + ':' + rowName, table: source.table, row: rowName, group: groupOf(config, rowName), gender: gender(pick(row, source.gender), source.table + ':' + rowName) };
      let parts;
      if (source.kind === 'single') {
        const mesh = firstAsset(row, source.mesh);
        // Variants: alternative meshes of the same item (e.g. shapes worn under other parts), kept in source order.
        const variants = source.variants ? (pick(row, source.variants.array) ?? []).map(v => assetPath(pick(v, source.variants.mesh))).filter(Boolean) : [];
        parts = mesh ? [{ slot: source.slot, mesh, ...(variants.length ? { variants } : {}), extras: extras(source.extras, row) }] : [];
      } else if (source.kind === 'set') {
        const entries = pick(row, source.parts.array);
        if (!Array.isArray(entries)) { issues.push({ code: 'set-array-missing', item: base.id }); continue; }
        parts = [];
        entries.forEach((entry, index) => {
          const mesh = firstAsset(entry, source.parts.mesh);
          if (!mesh) return;
          const slot = mapValue(source.parts.slots, pick(entry, source.parts.slot), base.id + ' slot');
          if (!slot) { issues.push({ code: 'slot-unmapped', item: base.id, index }); return; }
          parts.push({ slot, mesh, index, extras: extras(source.parts.extras, entry) });
        });
      } else throw Error('Unknown item table kind: ' + source.kind);
      if (!parts.length) continue;
      for (const part of parts) {
        const restriction = restrictedParts.find(rule => rule.slots.includes(part.slot) && part.mesh.toLowerCase().startsWith(rule.prefix.toLowerCase()));
        if (restriction) part.rigFamily = restriction.family;
      }
      const item = { ...base, kind: source.kind, parts };
      items.push(item); itemIndex.set(item.id, item);
    }
  }

  const thumbnails = config.thumbnails;
  if (thumbnails) {
    const byMesh = new Map();
    const meshKey = part => `${part.slot}:${part.mesh}`;
    for (const key of thumbnails.profiles) {
      const row = tables[thumbnails.table]?.[key];
      for (const feature of thumbnails.features) {
        const entries = pick(row, feature.field);
        if (!Array.isArray(entries)) continue;
        for (const { Value } of entries) {
          const item = itemIndex.get(`${feature.itemTable}:${Value?.ResourceName}`);
          const icon = assetPath(Value?.Icon);
          if (!icon || !item || item.parts.length !== 1 || item.thumbnail) continue;
          item.thumbnail = icon;
          byMesh.set(meshKey(item.parts[0]), icon);
        }
      }
    }
    for (const item of items) if (!item.thumbnail && item.parts.length === 1) {
      const icon = byMesh.get(meshKey(item.parts[0]));
      if (icon) item.thumbnail = icon;
    }
  }

  // Bases: distinct base meshes of the preset table; presets: rows that point at item rows.
  const presetSource = config.presets;
  const bases = new Map(), presets = [], standalone = [];
  for (const [rowName, row] of Object.entries(table(presetSource.table))) {
    const mesh = assetPath(pick(row, presetSource.baseMesh));
    const group = groupOf(config, rowName);
    if (presetSource.groups && !presetSource.groups.includes(group)) { standalone.push({ id: presetSource.table + ':' + rowName, row: rowName, mesh, group }); continue; }
    if (!mesh) { issues.push({ code: 'preset-base-mesh-missing', preset: rowName }); continue; }
    const customizeKey = pick(row, presetSource.gender);
    const g = gender(customizeKey, presetSource.table + ':' + rowName);
    const profile = bodyProfile(customizeKey);
    const known = bases.get(mesh);
    if (known && known.gender !== g) issues.push({ code: 'base-gender-conflict', mesh, preset: rowName });
    if (!known) bases.set(mesh, { id: mesh, mesh, gender: g, ...(rigFamily ? { rigFamily } : {}), extras: extras(presetSource.baseExtras, row) });
    const fills = [];
    for (const link of presetSource.links) {
      const key = nameValue(pick(row, link.field));
      if (!key) continue;
      const id = link.table + ':' + key;
      if (!itemIndex.has(id)) { issues.push({ code: 'preset-link-unresolved', preset: rowName, item: id }); continue; }
      fills.push(id);
    }
    presets.push({ id: presetSource.table + ':' + rowName, row: rowName, base: mesh, gender: g, items: fills, group, ...(profile ? { bodyProfile: profile } : {}) });
  }

  const bodyPresets = [];
  if (bodySpec) for (const [rowName, row] of Object.entries(tables[bodySpec.table] ?? {})) {
    const profile = bodyProfile(pick(row, bodySpec.key));
    const values = pick(row, bodySpec.values);
    if (profile && values && !Array.isArray(values) && typeof values === 'object' && Object.keys(values).length && Object.values(values).every(Number.isFinite)) {
      bodyPresets.push({ id: bodySpec.table + ':' + rowName, row: rowName, profile, values });
    }
  }

  const slots = config.slots.map(s => ({ ...s, candidates: { } }));
  for (const slot of slots) for (const g of new Set([...bases.values()].map(b => b.gender))) {
    slot.candidates[g] = items.filter(i => (i.gender === g || i.gender === config.anyGender) && i.parts.some(p => p.slot === slot.id)).length;
  }
  return { schemaVersion: 1, provider: config.provider, bases: [...bases.values()], presets, standalone, slots, items, issues, bodyPresets };
}

function extras(spec, value) {
  if (!spec) return undefined;
  const out = {};
  for (const [name, path] of Object.entries(spec)) {
    const v = pick(value, path);
    if (v === undefined || v === null || v === false || v === 0 || v === 'None' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && assetPath(v) === null && 'AssetPathName' in v)) continue;
    out[name] = typeof v === 'object' && v && 'AssetPathName' in v ? assetPath(v) : v;
  }
  return Object.keys(out).length ? out : undefined;
}
