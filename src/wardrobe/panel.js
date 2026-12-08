// Wardrobe panel (docs/wardrobe-design.md). Shown only when a registered game has a wardrobe provider.
// Pick a preset, change slots (one part of a set, a whole set, or empty), then assemble and open the result
// through the same loader as any extracted model. Game names come from the provider; none are coded here.
const STYLE = `
#wardrobe-dialog { width: 760px; overflow: auto; }
#wardrobe-dialog .wardrobe-grid { display: grid; grid-template-columns: 120px 1fr; gap: 8px 12px; align-items: center; margin: 14px 0; }
#wardrobe-dialog fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
#wardrobe-dialog .wardrobe-section + .wardrobe-section { border-top: 1px solid var(--line); padding-top: 12px; }
#wardrobe-dialog .wardrobe-section h3 { margin: 0; }
#wardrobe-dialog .wardrobe-section:has(.wardrobe-grid:empty) { display: none; }
#wardrobe-dialog .wardrobe-hair-note { margin: -4px 0 12px; }
#wardrobe-dialog select { width: 100%; }
#wardrobe-dialog .wardrobe-actions { display: flex; gap: 10px; align-items: center; margin-top: 14px; }
#wardrobe-dialog .wardrobe-state { min-height: 1.6em; }
#wardrobe-dialog .wardrobe-state.error { color: var(--danger, #ff8a8a); }
`;

import { searchSelect, SEARCH_SELECT_STYLE } from './search-select.js';

const appearanceLabels = { face: '얼굴 프리셋', hair: '헤어스타일' };

export function installWardrobe(loadFiles) {
  const api = window.desktop;
  if (!api?.wardrobeAvailable) return;
  const style = document.createElement('style'); style.textContent = STYLE + SEARCH_SELECT_STYLE; document.head.append(style);
  const launch = document.createElement('button'); launch.id = 'wardrobe-open'; launch.textContent = '옷장'; launch.hidden = true;
  // Placed only once a provider game is known: the toolbar is rebuilt with a fixed button list at startup
  // (workspace-ui.js), so the button goes next to the game-import button after that.
  const place = () => { if (launch.isConnected) return; const anchor = document.getElementById('game-import'); if (anchor) anchor.after(launch); else document.querySelector('header .row')?.append(launch); };
  const dialog = document.createElement('dialog'); dialog.id = 'wardrobe-dialog'; dialog.setAttribute('aria-labelledby', 'wardrobe-heading');
  dialog.innerHTML = `
    <div class="library-header"><div><h2 id="wardrobe-heading">옷장</h2><p class="muted">얼굴·헤어와 의상을 따로 고를 수 있습니다. 처음 쓰는 부품은 추출 시간이 걸립니다.</p></div><button id="wardrobe-close">닫기</button></div>
    <fieldset id="wardrobe-fields">
      <div class="wardrobe-grid">
        <label for="wardrobe-game">게임</label><select id="wardrobe-game"></select>
        <label for="wardrobe-preset">기본 모델</label><select id="wardrobe-preset"></select>
        <label id="wardrobe-body-label" for="wardrobe-body-preset" hidden>체형 프리셋</label><select id="wardrobe-body-preset" hidden></select>
        <span></span><label><input id="wardrobe-npc" type="checkbox"> NPC 부품도 보기</label>
        <span></span><label><input id="wardrobe-absent" type="checkbox"> 설치본에 없는 부품도 보기</label>
      </div>
      <section class="wardrobe-section" aria-labelledby="wardrobe-looks-heading">
        <h3 id="wardrobe-looks-heading">얼굴·헤어</h3>
        <div id="wardrobe-looks" class="wardrobe-grid"></div>
        <p id="wardrobe-hair-note" class="muted wardrobe-hair-note" hidden></p>
      </section>
      <section class="wardrobe-section" aria-labelledby="wardrobe-equipment-heading">
        <h3 id="wardrobe-equipment-heading">의상·장비</h3>
        <div class="wardrobe-grid"><label for="wardrobe-set-search">세트 전체</label><select id="wardrobe-set"><option value="">(선택 안 함)</option></select></div>
        <div id="wardrobe-slots" class="wardrobe-grid"></div>
      </section>
    </fieldset>
    <div class="wardrobe-actions"><button id="wardrobe-assemble" disabled>조립해서 보기</button><span id="wardrobe-state" class="muted wardrobe-state" role="status"></span></div>`;
  document.body.append(dialog);
  const $ = id => dialog.querySelector('#wardrobe-' + id);
  let available = [], catalog = null, catalogRoot = '', catalogRequest = 0, busy = false;
  const thumbnailRequests = new Map();
  const setPicker = searchSelect($('set'));
  const say = (text, error = false) => { $('state').textContent = text; $('state').classList.toggle('error', error); };
  const option = (value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; };

  async function refreshAvailable() { try { available = await api.wardrobeAvailable(); } catch { available = []; } if (available.length) place(); launch.hidden = !available.length; }
  refreshAvailable();
  launch.addEventListener('mouseenter', refreshAvailable);

  const preset = () => catalog?.presets.find(p => p.id === $('preset').value);
  const visible = item => item.gender === preset()?.gender || item.gender === 'any';
  const groupOk = item => item.group === 'player' || ($('npc').checked && item.group === 'npc');
  // Absent: listed by the data table, but the installed files lack the mesh (per slot; a set is absent if any part is).
  // Hidden by default; with the checkbox they are listed, labelled and not selectable.
  // A set counts as absent only when every part is absent; a partly absent set applies to its present parts only.
  const absentIn = (item, slot) => !!item.missing?.length && (slot ? item.missing.includes(slot) : item.slots.every(s => item.missing.includes(s)));
  const rigMismatch = (item, slot) => item.rigFamilies?.[slot] && item.rigFamilies[slot] !== preset()?.rigFamily;
  const listed = (item, slot) => !rigMismatch(item, slot) && (!absentIn(item, slot) || $('absent').checked);
  const itemOption = (item, text, slot) => {
    const absent = absentIn(item, slot);
    const o = option(item.id, text + (absent ? ' · 설치본에 없음' : ''));
    o.disabled = absent;
    return o;
  };
  function describe() {
    if (!catalog) return;
    const absent = catalog.items.filter(i => i.missing?.length).length, base = `부품 ${catalog.items.length}개 · 프리셋 ${catalog.presets.length}개`;
    say(base + (!catalog.installedChecked ? ' · 설치 여부 미확인(한 번 조립하거나 게임 폴더 목록을 열면 확인됩니다)' : !absent ? '' : $('absent').checked ? ` · 설치본에 없음 ${absent}개(선택 불가)` : ` · 설치본에 없어 숨김 ${absent}개`));
  }

  const slotSelects = () => [...dialog.querySelectorAll('select[data-slot]')];
  const selectable = (select, value) => [...select.options].some(o => o.value === value && !o.disabled);

  function requestThumbnails(rootId, ids) {
    const key = JSON.stringify([rootId, ids]);
    if (!thumbnailRequests.has(key)) {
      const request = api.wardrobeThumbnails(rootId, ids).catch(error => { thumbnailRequests.delete(key); throw error; });
      thumbnailRequests.set(key, request);
    }
    return thumbnailRequests.get(key);
  }
  window.addEventListener('studio-import-cache-cleared', () => thumbnailRequests.clear());

  function renderBodyPresets(p, preserve) {
    const select = $('body-preset');
    const current = preserve ? select.value : '';
    const presets = (catalog?.bodyPresets ?? []).filter(body => p?.bodyProfile && body.profile === p.bodyProfile);
    select.replaceChildren(option('', '현재 체형 유지'), ...presets.map(body => option(body.id, `게임 프리셋 ${body.row}`)));
    if (selectable(select, current)) select.value = current;
    select.hidden = $('body-label').hidden = !presets.length;
  }

  function renderSlots(preserve = false) {
    const keep = preserve ? new Map(slotSelects().map(select => [select.dataset.slot, select.value])) : new Map();
    const previousSet = preserve ? $('set').value : '';
    const p = preset(), slots = $('slots'), looks = $('looks'); slots.replaceChildren(); looks.replaceChildren();
    renderBodyPresets(p, preserve);
    const set = $('set'); set.replaceChildren(option('', '(선택 안 함)'));
    if (!p) { setPicker.sync(); return; }
    const presetItem = slot => p.items.find(id => catalog.items.find(i => i.id === id)?.slots.includes(slot));
    for (const slot of catalog.slots) {
      const appearanceLabel = appearanceLabels[slot.id];
      const withThumbnails = !!appearanceLabel && !!api.wardrobeThumbnails;
      const label = document.createElement('label'); label.htmlFor = 'wardrobe-slot-' + slot.id + '-search'; label.textContent = appearanceLabel ?? slot.label ?? slot.id;
      const select = document.createElement('select'); select.id = 'wardrobe-slot-' + slot.id; select.dataset.slot = slot.id;
      const current = presetItem(slot.id);
      select.append(option('', current ? `기본 · ${current.split(':').pop()}` : '기본 · 비어 있음'), option('@', '(비우기)'));
      if (withThumbnails && catalog.items.find(item => item.id === current)?.thumbnail) select.options[0].dataset.thumbnail = current;
      const selected = keep.get(slot.id);
      for (const item of catalog.items) if (item.slots.includes(slot.id) && visible(item) && (groupOk(item) || item.id === selected) && listed(item, slot.id)) {
        const entry = itemOption(item, item.row + (item.slots.length > 1 ? ' · 세트' : '') + (item.group !== 'player' ? ` · ${item.group}` : ''), slot.id);
        if (withThumbnails && item.thumbnail) entry.dataset.thumbnail = item.id;
        select.append(entry);
      }
      if (selectable(select, selected)) select.value = selected;
      (appearanceLabel ? looks : slots).append(label, select);
      const rootId = catalogRoot;
      searchSelect(select, withThumbnails ? { loadThumbnails: ids => requestThumbnails(rootId, ids) } : undefined);
    }
    for (const item of catalog.items) if (item.slots.filter(slot => !Object.hasOwn(appearanceLabels, slot)).length > 1 && visible(item) && groupOk(item) && listed(item)) set.append(itemOption(item, `${item.row} (${item.slots.length}부위)` + (item.missing?.length && !absentIn(item) ? ` · 설치본에 있는 ${item.slots.length - item.missing.length}부위만 적용` : '')));
    if (selectable(set, previousSet)) set.value = previousSet;
    setPicker.sync();
  }

  async function loadCatalog() {
    const rootId = $('game').value; if (!rootId) return;
    const request = ++catalogRequest;
    catalog = null; catalogRoot = ''; $('preset').replaceChildren(); $('hair-note').hidden = true; renderSlots();
    say('옷장 목록을 읽는 중입니다. 처음에는 1분 정도 걸릴 수 있습니다.'); $('assemble').disabled = true;
    try {
      const next = await api.wardrobeCatalog(rootId);
      if (request !== catalogRequest) return;
      catalog = next; catalogRoot = rootId;
      $('preset').replaceChildren(...catalog.presets.map(p => option(p.id, `${p.row} (${p.gender === 'female' ? '여성' : p.gender === 'male' ? '남성' : p.gender})`)));
      $('assemble').textContent = '조립해서 보기'; renderSlots(); describe(); $('assemble').disabled = !preset();
    } catch (error) { if (request === catalogRequest) say(error.message, true); }
  }

  // An assemble loads the game index, so a list that was unchecked can now hide absent items. Keep the user's choices.
  async function refreshAvailability() {
    if (!catalog || catalog.installedChecked) return;
    const next = await api.wardrobeCatalog(catalogRoot).catch(() => null); if (!next?.installedChecked) return;
    catalog = next; renderSlots(true);
  }

  $('preset').onchange = () => { $('hair-note').hidden = true; renderSlots(); };
  $('npc').onchange = () => renderSlots(true);
  $('absent').onchange = () => { renderSlots(true); describe(); };
  $('game').onchange = loadCatalog;
  $('set').onchange = () => {
    const item = catalog?.items.find(i => i.id === $('set').value); if (!item) return;
    let skipped = 0;
    for (const select of $('slots').querySelectorAll('select[data-slot]')) if (item.slots.includes(select.dataset.slot)) {
      if (absentIn(item, select.dataset.slot)) { skipped++; continue; }
      select.value = item.id; select.dispatchEvent(new Event('change'));
    }
    if (skipped) say(`${item.row}: 설치본에 없는 ${skipped}부위는 적용하지 않고 기존 선택을 유지했습니다.`);
  };
  $('close').onclick = () => dialog.close();

  $('assemble').onclick = async () => {
    const p = preset(), rootId = catalogRoot;
    if (busy || !p || !rootId) return;
    busy = true; $('assemble').disabled = true; $('fields').disabled = true;
    const bodyPreset = $('body-preset').value;
    const selection = [p.id];
    for (const select of slotSelects()) {
      if (select.value === '@') selection.push('@' + select.dataset.slot);
      else if (select.value) selection.push(select.value + '@' + select.dataset.slot);
    }
    try {
      await api.wardrobeAssemble(rootId, selection, bodyPreset);
      let status;
      for (;;) {
        await new Promise(r => setTimeout(r, 700)); status = await api.wardrobeStatus();
        const p = status.progress;
        if (p) say(p.stage === 'part' ? `부품 ${p.index + 1}/${p.total} 준비 중 (${p.slot})` : p.stage === 'assemble' ? '조립 중' : p.stage === 'index' ? '게임 목록을 만드는 중' : '준비 중');
        if (!status.running) break;
      }
      if (status.error) throw new Error(status.error);
      await loadFiles(await api.wardrobeOpen(), { rootId, base: p.base ?? p.id, bodyPreset });
      const hidden = status.result?.rules?.rootSection === 'hidden';
      const hair = status.result?.replacements?.find(replacement => replacement.slot === 'hair');
      $('hair-note').hidden = !hair;
      if (hair) {
        const row = id => catalog.items.find(item => item.id === id)?.row ?? id;
        $('hair-note').textContent = `현재 모델은 ${row(hair.by.item)} 장비에 지정된 헤어(${row(hair.item)})를 사용합니다.`;
      }
      $('assemble').textContent = '변경 적용';
      say(`조립했습니다. 부품 ${status.result.parts.length}개${hidden ? '' : ' · 기본 몸과 의상이 겹쳐 보일 수 있습니다'}.`);
      if (dialog.open) dialog.close();
    } catch (error) { say(error.message, true); }
    finally { await refreshAvailability(); busy = false; $('fields').disabled = false; $('assemble').disabled = !preset(); }
  };

  launch.onclick = async () => {
    await refreshAvailable();
    const rootId = $('game').value;
    $('game').replaceChildren(...available.map(a => option(a.rootId, `${a.label} · ${a.root}`)));
    if (selectable($('game'), rootId)) $('game').value = rootId;
    if (!dialog.open) dialog.showModal();
    if (!busy && $('game').value !== catalogRoot) await loadCatalog();
  };
}
