// Searchable picker over a native <select> (wardrobe panel). The <select> stays the source of truth (value, change
// event, form code unchanged) and is hidden; a text field opens the full list on click and filters it as the user types.
// Order: matches whose text contains the query earliest come first (position 0, then 1, ...), ties keep list order.

export function rankOptions(options, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return options.map((option, order) => ({ option, order, at: -1 }));
  const ranked = [];
  options.forEach((option, order) => { const at = option.text.toLowerCase().indexOf(q); if (at >= 0) ranked.push({ option, order, at }); });
  return ranked.sort((a, b) => a.at - b.at || a.order - b.order);
}

export const SEARCH_SELECT_STYLE = `
.search-select { position: relative; min-width: 0; }
.search-select > input { width: 100%; padding-right: 28px; }
.search-select::after { content: ''; position: absolute; right: 11px; top: 50%; width: 6px; height: 6px; margin-top: -5px; border: solid var(--muted); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); pointer-events: none; }
.search-select > ul { position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 20; max-height: 320px; overflow: auto; margin: 0; padding: 4px; list-style: none; background: var(--raised, #2a2f37); border: 1px solid var(--line); border-radius: var(--radius, 6px); box-shadow: 0 10px 28px rgba(0, 0, 0, .45); }
.search-select.up > ul { top: auto; bottom: calc(100% + 4px); }
.search-select li { padding: 6px 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.search-select li[aria-selected="true"] { color: var(--accent); }
.search-select li.active { background: var(--line); }
.search-select li[aria-disabled="true"] { color: var(--muted); opacity: .6; cursor: not-allowed; }
.search-select li mark { background: none; color: var(--accent); font-weight: 650; }
.search-select li.with-thumbnail { display: flex; align-items: center; gap: 10px; min-height: 64px; }
.search-select li img { width: 52px; height: 52px; object-fit: contain; flex: 0 0 auto; border-radius: 4px; background: var(--line); }
.search-select li .search-label { overflow: hidden; text-overflow: ellipsis; }
.search-select .empty { color: var(--muted); cursor: default; }
`;

let serial = 0;
export function searchSelect(select, { loadThumbnails } = {}) {
  const box = document.createElement('div'); box.className = 'search-select';
  const input = document.createElement('input'); input.type = 'text'; input.id = select.id + '-search'; input.autocomplete = 'off'; input.spellcheck = false;
  const list = document.createElement('ul'); list.id = 'search-select-list-' + (++serial); list.setAttribute('role', 'listbox'); list.hidden = true;
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-controls', list.id);
  select.hidden = true; select.tabIndex = -1;
  select.replaceWith(box); box.append(input, list, select);
  let shown = [], active = -1;
  let thumbnails, loading;
  function showThumbnail(li, option) {
    const key = option.dataset.thumbnail;
    const image = thumbnails?.[key];
    li.classList.toggle('with-thumbnail', !!key && (!thumbnails || !!image));
    if (!image) return;
    const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.src = image;
    li.prepend(img);
  }
  function requestThumbnails() {
    if (!loadThumbnails || thumbnails || loading) return;
    const ids = [...new Set([...select.options].map(option => option.dataset.thumbnail).filter(Boolean))];
    if (!ids.length) return;
    loading = Promise.resolve().then(() => loadThumbnails(ids)).then(images => {
      thumbnails = images;
      if (!list.hidden) shown.forEach(({ option }, i) => showThumbnail(list.children[i], option));
    }).catch(() => {}).finally(() => { loading = null; });
  }
  const current = () => select.options[select.selectedIndex];
  const sync = () => { input.value = current()?.text ?? ''; input.placeholder = ''; };
  const move = (from, step) => { for (let i = from + step; i >= 0 && i < shown.length; i += step) if (!shown[i].option.disabled) return i; return from; };
  const setActive = i => {
    list.querySelector('li.active')?.classList.remove('active'); active = i;
    const li = list.children[i]; if (!li || !shown[i]) { input.removeAttribute('aria-activedescendant'); return; }
    li.classList.add('active'); input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' });
  };
  function render(query) {
    shown = rankOptions([...select.options], query); list.replaceChildren();
    if (!shown.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = '일치하는 항목이 없습니다'; list.append(li); active = -1; return; }
    const q = String(query ?? '').trim().length;
    shown.forEach(({ option, at }, i) => {
      const li = document.createElement('li'); li.id = list.id + '-' + i; li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(option === current())); if (option.disabled) li.setAttribute('aria-disabled', 'true');
      const text = document.createElement('span'); text.className = 'search-label';
      if (at >= 0 && q) { const mark = document.createElement('mark'); mark.textContent = option.text.slice(at, at + q); text.append(option.text.slice(0, at), mark, option.text.slice(at + q)); }
      else text.textContent = option.text;
      li.append(text); showThumbnail(li, option);
      li.title = option.text;
      li.addEventListener('mousedown', event => { event.preventDefault(); if (!option.disabled) choose(option); });
      list.append(li);
    });
    const selected = q ? -1 : shown.findIndex(s => s.option === current());
    setActive(selected >= 0 ? selected : move(-1, 1));
  }
  function open() {
    if (!list.hidden) return;
    const rect = input.getBoundingClientRect(), view = box.closest('dialog')?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
    box.classList.toggle('up', view.bottom - rect.bottom < 240 && rect.top - view.top > view.bottom - rect.bottom);
    input.placeholder = current()?.text ?? ''; input.value = '';
    list.hidden = false; input.setAttribute('aria-expanded', 'true'); render('');
    requestThumbnails();
  }
  function close() { if (list.hidden) return; list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); sync(); }
  function choose(option) { if (select.value !== option.value) { select.value = option.value; select.dispatchEvent(new Event('change', { bubbles: true })); } close(); }
  input.addEventListener('mousedown', () => { if (document.activeElement === input) list.hidden ? open() : close(); });
  input.addEventListener('focus', open);
  input.addEventListener('blur', close);
  input.addEventListener('input', () => { if (list.hidden) { list.hidden = false; input.setAttribute('aria-expanded', 'true'); } render(input.value); requestThumbnails(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (list.hidden) open(); else setActive(move(active, event.key === 'ArrowDown' ? 1 : -1)); }
    else if (event.key === 'Enter') { if (!list.hidden && shown[active] && !shown[active].option.disabled) { event.preventDefault(); choose(shown[active].option); } }
    else if (event.key === 'Escape') { if (!list.hidden) { event.preventDefault(); event.stopPropagation(); close(); } }
  });
  select.addEventListener('change', sync);
  sync();
  return { input, sync };
}
