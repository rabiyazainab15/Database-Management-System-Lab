/* global GM */
// Promotions (FR-PRC-03/04): % off, Rs off each, buy X get Y free; on a product or a whole category.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast } = GM;
  await GM.layout.init({ title: 'Promotions', crumb: 'Catalog' });
  const page = $('#page');
  let promos = [];
  let state = 'LIVE';
  const [cats, products] = await Promise.all([api('/categories'), api('/products?status=active')]);

  const STATE = { LIVE: ['good', 'Live now'], UPCOMING: ['info', 'Upcoming'], ENDED: ['', 'Ended'], OFF: ['', 'Switched off'] };
  const offer = (p) => p.type === 'PERCENT' ? `${fmt.num(p.value)}% off`
    : p.type === 'FIXED' ? `Rs ${fmt.num(p.value)} off each` : `Buy ${p.buyQty}, get ${p.getQty} free`;

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Promotions</h1><p>The billing screen applies these automatically. The customer always gets the best valid combination: the best single offer, or all stackable offers together.</p></div>
      <div class="page-actions"><button class="btn btn-primary" id="new">${raw(icon('plus'))}New promotion</button></div>
    </div>
    <div class="card">
      <div class="tabs" role="tablist" id="tabs"></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Promotion</th><th>Offer</th><th>Applies to</th><th>Dates</th><th class="num">Used</th><th class="num">Discount given</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div>
    </div>`;

  async function load() {
    promos = await api('/promotions');
    render();
  }
  function render() {
    $('#tabs').innerHTML = Object.entries(STATE).map(([k, [, label]]) => html`<button class="tab" data-state="${k}" aria-selected="${String(k === state)}">${label}<span class="count">${promos.filter((p) => p.state === k).length}</span></button>`).join('');
    const rows = promos.filter((p) => p.state === state);
    $('#rows').innerHTML = rows.length ? rows.map((p) => html`<tr>
      <td><div class="cell-main">${p.name}</div><div class="cell-sub">${raw(p.isStackable ? '<span class="badge brand">Stackable</span>' : 'Not stackable')}</div></td>
      <td><span class="offer">${offer(p)}</span></td>
      <td>${raw(p.productId ? html`<div class="cell-main">${p.productName}</div><div class="cell-sub">Product · ${p.productCode}</div>`
                          : html`<div class="cell-main">${p.categoryPath}</div><div class="cell-sub">Whole category</div>`)}</td>
      <td><div>${fmt.date(p.startDate)} – ${fmt.date(p.endDate)}</div><div class="cell-sub"><span class="badge ${STATE[p.state][0]}">${STATE[p.state][1]}</span></div></td>
      <td class="num">${fmt.int(p.timesUsed)} lines</td>
      <td class="num cell-main">${fmt.money(p.discountGiven)}</td>
      <td class="actions"><button class="btn btn-ghost btn-sm" data-edit="${p.id}">${raw(icon('edit'))}Edit</button></td></tr>`).join('')
      : html`<tr><td colspan="7"><div class="empty">${raw(icon('sparkles'))}<strong>Nothing here</strong>No ${STATE[state][1].toLowerCase()} promotions.</div></td></tr>`;
  }

  const dateStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  async function edit(p = null) {
    const now = new Date();
    const later = new Date(); later.setDate(later.getDate() + 14);
    const x = p || { type: 'PERCENT', startDate: dateStr(now), endDate: dateStr(later), isStackable: false, isActive: true };
    const locked = p && p.timesUsed > 0;
    const ok = await modal({
      title: p ? `Edit ${p.name}` : 'New promotion', wide: true, submitText: p ? 'Save' : 'Create promotion',
      subtitle: locked ? 'Already used on bills: only the name, dates, stacking and on/off can change.' : 'Pick the offer, what it applies to, and when.',
      body: html`
        <div class="field"><label for="p-name">Name</label><input class="input" id="p-name" name="name" value="${x.name || ''}" placeholder="e.g. Ramadan drinks 10% off" required></div>
        <div class="field"><label>Offer</label><div class="segmented" id="p-type" role="group">
          ${raw([['PERCENT', '% off'], ['FIXED', 'Rs off each'], ['BUY_X_GET_Y', 'Buy X get Y']].map(([k, t]) =>
            html`<button type="button" data-type="${k}" aria-pressed="${String(k === x.type)}" ${raw(locked ? 'disabled' : '')}>${t}</button>`).join(''))}</div></div>
        <div class="form-grid">
          <div class="field" data-show="PERCENT FIXED"><label for="p-val" id="p-val-label">Discount</label><div class="input-group"><input class="input" id="p-val" name="value" type="number" step="0.01" min="0.01" value="${x.value ?? ''}" ${raw(locked ? 'disabled' : '')}><span class="addon" id="p-val-unit">%</span></div></div>
          <div class="field" data-show="BUY_X_GET_Y"><label for="p-buy">Customer buys</label><input class="input" id="p-buy" name="buyQty" type="number" min="1" step="1" value="${x.buyQty ?? 2}" ${raw(locked ? 'disabled' : '')}></div>
          <div class="field" data-show="BUY_X_GET_Y"><label for="p-get">Gets free</label><input class="input" id="p-get" name="getQty" type="number" min="1" step="1" value="${x.getQty ?? 1}" ${raw(locked ? 'disabled' : '')}></div>
        </div>
        <div class="field"><label>Applies to</label><div class="segmented" id="p-target" role="group">
          <button type="button" data-target="product" aria-pressed="${String(!x.categoryId)}" ${raw(locked ? 'disabled' : '')}>One product</button>
          <button type="button" data-target="category" aria-pressed="${String(!!x.categoryId)}" ${raw(locked ? 'disabled' : '')}>A whole category</button></div></div>
        <div class="field" data-target-show="product"><label for="p-prod">Product</label><select class="select" id="p-prod" name="productId" ${raw(locked ? 'disabled' : '')}>
          ${raw(products.map((pr) => html`<option value="${pr.id}" ${raw(pr.id === x.productId ? 'selected' : '')}>${pr.name} (${pr.code})</option>`).join(''))}</select></div>
        <div class="field" data-target-show="category"><label for="p-cat">Category</label><select class="select" id="p-cat" name="categoryId" ${raw(locked ? 'disabled' : '')}>
          ${raw(cats.filter((c) => c.isActive).map((c) => html`<option value="${c.id}" ${raw(c.id === x.categoryId ? 'selected' : '')}>${'   '.repeat(c.depth - 1)}${c.name}</option>`).join(''))}</select>
          <span class="hint">Includes all its sub-categories</span></div>
        <div class="form-grid">
          <div class="field"><label for="p-start">Starts</label><input class="input" id="p-start" name="startDate" type="date" value="${x.startDate}" required></div>
          <div class="field"><label for="p-end">Ends</label><input class="input" id="p-end" name="endDate" type="date" value="${x.endDate}" required></div>
        </div>
        <label class="switch"><input type="checkbox" name="isStackable" ${raw(x.isStackable ? 'checked' : '')}><span class="track"></span>
          <span><strong>Stackable</strong><br><span class="hint">Can combine with other stackable offers on the same item</span></span></label>
        ${raw(p ? html`<label class="switch"><input type="checkbox" name="isActive" ${raw(x.isActive ? 'checked' : '')}><span class="track"></span><span><strong>Switched on</strong></span></label>` : '')}`,
      async onSubmit(f) {
        const type = $('#p-type [aria-pressed="true"]').dataset.type;
        const target = $('#p-target [aria-pressed="true"]').dataset.target;
        const body = {
          name: f.name.value, type, value: f.value.value, buyQty: f.buyQty.value, getQty: f.getQty.value,
          productId: target === 'product' ? f.productId.value : null, categoryId: target === 'category' ? f.categoryId.value : null,
          startDate: f.startDate.value, endDate: f.endDate.value, isStackable: f.isStackable.checked,
        };
        if (p) return api(`/promotions/${p.id}`, { method: 'PUT', body: { ...body, isActive: f.isActive.checked } });
        return api('/promotions', { method: 'POST', body });
      },
    });
    if (ok) { toast(p ? 'Promotion saved.' : 'Promotion created.'); load(); }
  }

  // show/hide fields in the open dialog as the offer type and target change
  document.addEventListener('click', (e) => {
    const typeBtn = e.target.closest('#p-type [data-type]');
    const targetBtn = e.target.closest('#p-target [data-target]');
    if (typeBtn) { $$('#p-type button').forEach((b) => b.setAttribute('aria-pressed', String(b === typeBtn))); syncDialog(); }
    if (targetBtn) { $$('#p-target button').forEach((b) => b.setAttribute('aria-pressed', String(b === targetBtn))); syncDialog(); }
  });
  function syncDialog() {
    const type = $('#p-type [aria-pressed="true"]')?.dataset.type;
    const target = $('#p-target [aria-pressed="true"]')?.dataset.target;
    $$('[data-show]').forEach((el) => { el.hidden = !el.dataset.show.split(' ').includes(type); });
    $$('[data-target-show]').forEach((el) => { el.hidden = el.dataset.targetShow !== target; });
    if ($('#p-val-unit')) $('#p-val-unit').textContent = type === 'PERCENT' ? '%' : 'Rs';
  }
  new MutationObserver(() => { if ($('#p-type')) syncDialog(); }).observe(document.body, { childList: true });

  $('#new').addEventListener('click', () => edit());
  $('#rows').addEventListener('click', (e) => { const id = e.target.closest('[data-edit]')?.dataset.edit; if (id) edit(promos.find((p) => p.id === Number(id))); });
  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-state]'); if (t) { state = t.dataset.state; render(); } });
  load().catch((err) => toast(err.message, 'bad'));
})();
