/* global GM */
// One product: details, selling units, prices and their history, stock batches (FEFO), suppliers.
// Also the "New product" form (?new=1).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, confirm, barChart } = GM;
  const params = new URLSearchParams(location.search);
  const isNew = params.has('new');
  await GM.layout.init({ title: isNew ? 'New product' : 'Product', crumb: 'Catalog' });
  const canEdit = GM.layout.can('products.edit');
  const canPrice = GM.layout.can('prices.edit');
  const page = $('#page');
  const [cats, taxes] = await Promise.all([api('/categories'), api('/tax-classes')]);

  const BASE = { g: 'grams (g)', ml: 'millilitres (ml)', pc: 'pieces (pc)' };
  const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const catOptions = (sel) => cats.filter((c) => c.isActive || c.id === sel).map((c) =>
    html`<option value="${c.id}" ${raw(c.id === sel ? 'selected' : '')}>${'   '.repeat(c.depth - 1)}${c.name}</option>`).join('');
  const taxOptions = (sel) => taxes.map((t) => html`<option value="${t.id}" ${raw(t.id === sel ? 'selected' : '')}>${t.name} (${t.rate}%)</option>`).join('');
  // price of a base unit shown per kg / L / piece
  const perBig = (v, unit) => (unit === 'g' ? `${fmt.money2(v * 1000)} / kg` : unit === 'ml' ? `${fmt.money2(v * 1000)} / L` : `${fmt.money2(v)} / pc`);

  const id = Number(params.get('id'));
  let p;

  async function load() {
    p = await api(`/products/${id}`);
    document.title = `${p.name} · Grocery Mart`;
    $('.crumbs strong').textContent = p.name;
    render();
  }

  function render() {
    const main = p.units.find((u) => u.isSellable && u.price) || {};
    const status = { OK: ['good', 'In stock'], LOW: ['warn', 'Low stock'], OUT: ['bad', 'Out of stock'] }[p.stock.status];
    const revenue30 = p.sales30.reduce((a, d) => a + d.revenue, 0);
    const qty30 = p.sales30.reduce((a, d) => a + d.qty, 0);
    page.innerHTML = html`
      <div class="page-head">
        <div class="prod-head">
          <div class="prod-icon">${raw(icon('box'))}</div>
          <div>
            <h1>${p.name}</h1>
            <p><span class="code-pill">${p.code}</span> ${p.brand ? `· ${p.brand} ` : ''}· ${p.categoryPath}</p>
            <div class="badges">
              ${raw(p.isActive ? '<span class="badge good"><span class="dot"></span>Active</span>' : '<span class="badge"><span class="dot"></span>Inactive</span>')}
              <span class="badge ${status[0]}">${status[1]}</span>
              <span class="badge">${p.taxRate > 0 ? `${p.taxRate}% GST` : 'Tax exempt'}</span>
              ${raw(p.isLoose ? '<span class="badge info">Sold loose (decimals)</span>' : '')}
              ${raw(p.returnable ? '' : '<span class="badge warn">Non-returnable</span>')}
            </div>
          </div>
        </div>
        <div class="page-actions">
          <a class="btn" href="/products.html">${raw(icon('chevronLeft'))}All products</a>
          ${raw(canEdit ? html`<button class="btn" id="edit">${raw(icon('edit'))}Edit details</button>
            <button class="btn" id="toggle">${p.isActive ? 'Deactivate' : 'Activate'}</button>
            ${raw(!p.hasHistory ? html`<button class="btn btn-danger" id="delete">Delete</button>` : '')}` : '')}
        </div>
      </div>

      <div class="grid grid-4" style="margin-bottom:16px">
        ${raw(kpi('Sellable stock', fmt.qty(p.stock.sellableQty, p.baseUnit), 'box',
          p.stock.expiredQty > 0 ? html`<span class="badge bad">${fmt.qty(p.stock.expiredQty, p.baseUnit)} expired</span>` : html`reorder at ${fmt.qty(p.reorderLevel, p.baseUnit)}`))}
        ${raw(kpi('Stock value', fmt.money(p.stock.stockValue), 'cash', `${p.batches.length} batch${p.batches.length === 1 ? '' : 'es'} at exact cost`))}
        ${raw(kpi('Sales, last 30 days', fmt.compactMoney(revenue30), 'trend', html`${fmt.qty(qty30, p.baseUnit)} sold`))}
        ${raw(kpi('Price today', main.price ? fmt.money2(main.price) : '—', 'receipt', main.unitName ? html`per ${main.unitName}${main.printedPrice ? ` · MRP ${fmt.money2(main.printedPrice)}` : ''}` : 'No sellable unit'))}
      </div>

      <div class="card" style="margin-bottom:16px">
        <div class="card-head"><div><h2>Sales, last 30 days</h2><p>Revenue per day from completed bills</p></div></div>
        <div class="card-body"><div id="chart"></div></div>
      </div>

      <div class="card">
        <div class="tabs" role="tablist">
          ${raw([['units', 'Units & prices', p.units.length], ['history', 'Price history', p.prices.length], ['batches', 'Stock batches', p.batches.length],
                 ['suppliers', 'Suppliers', p.suppliers.length], ['details', 'Details', null]].map(([k, t, n], i) =>
            html`<button class="tab" role="tab" data-tab="${k}" aria-selected="${String(i === 0)}">${t}${raw(n !== null ? html`<span class="count">${n}</span>` : '')}</button>`).join(''))}
        </div>
        <div id="tab-body"></div>
      </div>`;

    const days = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const hit = p.sales30.find((x) => x.day === key);
      days.push({ label: fmt.date(key), short: fmt.dayShort(key), value: hit ? hit.revenue : 0, qty: hit ? hit.qty : 0, muted: i === 0 });
    }
    barChart($('#chart'), days, { height: 200, label: 'Revenue', sub: { label: 'Sold', format: (x) => fmt.qty(x.qty, p.baseUnit) } });

    showTab('units');
    $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
    if (canEdit) {
      $('#edit').addEventListener('click', editDetails);
      $('#toggle').addEventListener('click', toggleActive);
      if ($('#delete')) $('#delete').addEventListener('click', deleteProduct);
    }
  }

  function kpi(label, value, iconName, sub) {
    return html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(iconName))}</span></div>
      <div class="kpi-value" style="font-size:22px">${value}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
  }

  function showTab(name) {
    $$('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
    const body = $('#tab-body');
    if (name === 'units') body.innerHTML = unitsTab();
    if (name === 'history') body.innerHTML = historyTab();
    if (name === 'batches') body.innerHTML = batchesTab();
    if (name === 'suppliers') body.innerHTML = suppliersTab();
    if (name === 'details') body.innerHTML = detailsTab();
    if (name === 'units') wireUnits();
  }

  function unitsTab() {
    return html`
      <div class="toolbar"><span class="muted small grow">Stock is counted in ${BASE[p.baseUnit]}. Each unit converts to that base unit. Prices include tax and can never be above the printed price.</span>
        ${raw(canEdit ? html`<button class="btn btn-sm" id="add-unit">${raw(icon('plus'))}Add unit</button>` : '')}</div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Unit</th><th>Contains</th><th>Barcode / code</th><th class="num">Printed price</th><th class="num">Price today</th><th>Status</th><th class="actions"></th></tr></thead>
        <tbody>${raw(p.units.map((u) => html`<tr>
          <td class="cell-main">${u.unitName}</td>
          <td>${fmt.qty(u.factor, p.baseUnit)}</td>
          <td>${raw(u.barcode ? html`<span class="mono">${u.barcode}</span>` : '')}${raw(u.internalCode ? html` <span class="code-pill">${u.internalCode}</span>` : '')}</td>
          <td class="num">${u.printedPrice ? fmt.money2(u.printedPrice) : '—'}</td>
          <td class="num cell-main">${u.price ? fmt.money2(u.price) : '—'}</td>
          <td>${raw(!u.isActive ? '<span class="badge">Inactive</span>' : u.isSellable ? '<span class="badge good">Sellable</span>' : '<span class="badge info">Purchase only</span>')}</td>
          <td class="actions">
            ${raw(canPrice && u.isSellable ? html`<button class="btn btn-ghost btn-sm" data-price="${u.id}">${raw(icon('cash'))}Change price</button>` : '')}
            ${raw(canEdit ? html`<button class="btn btn-ghost btn-sm" data-unit="${u.id}">${raw(icon('edit'))}Edit</button>` : '')}
          </td></tr>`).join(''))}</tbody>
      </table></div>`;
  }

  function historyTab() {
    if (!p.prices.length) return '<div class="empty">No prices yet.</div>';
    // % change against the previous period of the same unit
    const prev = {};
    const sorted = [...p.prices].sort((a, b) => a.startDate.localeCompare(b.startDate));
    const change = {};
    for (const r of sorted) { if (prev[r.unitId]) change[r.id] = ((r.price - prev[r.unitId]) / prev[r.unitId]) * 100; prev[r.unitId] = r.price; }
    const t = today();
    return html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Unit</th><th class="num">Price</th><th>Change</th><th>From</th><th>To</th><th>Set by</th><th></th></tr></thead>
      <tbody>${raw(p.prices.map((r) => {
        const state = r.startDate > t ? ['info', 'Upcoming'] : (!r.endDate || r.endDate >= t) ? ['good', 'Current'] : ['', 'Past'];
        return html`<tr><td class="cell-main">${r.unitName}</td><td class="num cell-main">${fmt.money2(r.price)}</td>
          <td>${raw(change[r.id] !== undefined ? `<span class="delta ${change[r.id] > 0 ? 'down' : 'up'}">${change[r.id] > 0 ? '+' : ''}${change[r.id].toFixed(1)}%</span>` : '<span class="muted">first price</span>')}</td>
          <td>${fmt.date(r.startDate)}</td><td>${r.endDate ? fmt.date(r.endDate) : 'open'}</td><td>${r.setBy}</td>
          <td><span class="badge ${state[0]}">${state[1]}</span></td></tr>`;
      }).join(''))}</tbody></table></div>`;
  }

  function batchesTab() {
    if (!p.batches.length) return html`<div class="empty">${raw(icon('inbox'))}<strong>No stock</strong>Batches appear when a delivery is received.</div>`;
    return html`<div class="toolbar"><span class="muted small">Sold first-expiry-first-out (FEFO): the top row is sold first. Expired batches cannot be sold.</span></div>
      <div class="table-wrap"><table class="table">
      <thead><tr><th>Sell order</th><th>Batch</th><th>Received</th><th>Expiry</th><th class="num">Quantity</th><th class="num">Cost</th><th class="num">Value</th></tr></thead>
      <tbody>${raw(p.batches.map((b, i) => {
        const exp = b.expiry === null ? ['', 'No expiry'] : b.daysLeft < 0 ? ['bad', 'Expired'] : b.daysLeft <= 7 ? ['warn', b.daysLeft === 0 ? 'Today' : `${b.daysLeft} days left`] : ['good', `${b.daysLeft} days left`];
        return html`<tr><td>${b.daysLeft < 0 ? '—' : `#${i + 1}`}</td><td class="mono">B-${b.id}</td><td>${fmt.date(b.receivedAt)}</td>
          <td>${b.expiry ? fmt.date(b.expiry) : '—'} <span class="badge ${exp[0]}">${exp[1]}</span></td>
          <td class="num cell-main">${fmt.qty(b.qty, p.baseUnit)}</td><td class="num">${perBig(b.cost, p.baseUnit)}</td>
          <td class="num">${fmt.money(b.qty * b.cost)}</td></tr>`;
      }).join(''))}</tbody></table></div>`;
  }

  function suppliersTab() {
    if (!p.suppliers.length) return '<div class="empty">No supplier supplies this product yet.</div>';
    return html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Supplier</th><th>Buys as</th><th class="num">Agreed cost</th><th class="num">Cost per base</th><th class="num">Lead time</th><th class="num">Min order</th></tr></thead>
      <tbody>${raw(p.suppliers.map((s, i) => html`<tr><td class="cell-main">${s.name} ${raw(i === 0 && p.suppliers.length > 1 ? '<span class="badge good">Cheapest</span>' : '')}</td>
        <td>${s.purchaseUnit} <span class="cell-sub">= ${fmt.qty(s.factor, p.baseUnit)}</span></td><td class="num">${fmt.money2(s.unitCost)}</td>
        <td class="num">${perBig(s.unitCost / s.factor, p.baseUnit)}</td><td class="num">${s.leadTime} days</td><td class="num">${fmt.num(s.minOrder)}</td></tr>`).join(''))}</tbody></table></div>`;
  }

  function detailsTab() {
    const item = (k, v) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`;
    return html`<div class="card-body"><dl class="dl">${raw([
      item('Code', p.code), item('Brand', p.brand || '—'), item('Category', p.categoryPath), item('Tax class', `${p.taxName} (${p.taxRate}%)`),
      item('Counted in', BASE[p.baseUnit]), item('Sold loose', p.isLoose ? 'Yes, decimals allowed' : 'No, whole units only'),
      item('Reorder level', fmt.qty(p.reorderLevel, p.baseUnit)), item('Safety stock', fmt.qty(p.safetyStock, p.baseUnit)),
      item('Target stock', fmt.qty(p.targetStock, p.baseUnit)), item('Shelf life', p.shelfLifeDays ? `${p.shelfLifeDays} days` : 'Does not expire'),
      item('Shelf location', p.shelfLocation || '—'), item('Created', fmt.date(p.createdAt)),
    ].join(''))}</dl></div>`;
  }

  function wireUnits() {
    $$('[data-price]').forEach((b) => b.addEventListener('click', () => changePrice(p.units.find((u) => u.id === Number(b.dataset.price)))));
    $$('[data-unit]').forEach((b) => b.addEventListener('click', () => editUnit(p.units.find((u) => u.id === Number(b.dataset.unit)))));
    if ($('#add-unit')) $('#add-unit').addEventListener('click', addUnit);
  }

  async function changePrice(u) {
    const ok = await modal({
      title: `Change price: ${u.unitName}`,
      subtitle: `Now ${fmt.money2(u.price)}${u.printedPrice ? ` · printed price ${fmt.money2(u.printedPrice)}` : ''}. Old bills keep their old price.`,
      submitText: 'Save new price',
      body: html`<div class="form-grid">
        <div class="field"><label for="np">New price (Rs)</label><input class="input" id="np" name="price" type="number" step="0.01" min="0.01" value="${u.price}" required></div>
        <div class="field"><label for="sd">Starts on</label><input class="input" id="sd" name="start" type="date" min="${tomorrow()}" value="${tomorrow()}" required></div>
      </div><p class="hint muted small">New prices start tomorrow at the earliest, so bills open today keep today's price (EC-06). The current price ends the day before. Price periods never overlap (BR-06).</p>`,
      onSubmit: (f) => api(`/units/${u.id}/prices`, { method: 'POST', body: { price: Number(f.price.value), startDate: f.start.value } }),
    });
    if (ok) { toast('New price saved.'); load(); }
  }

  const unitFields = (u = {}, isNewUnit = false) => html`<div class="form-grid">
    <div class="field"><label for="un">Unit name</label><input class="input" id="un" name="unitName" value="${u.unitName || ''}" placeholder="e.g. Dozen, Carton (24)" required></div>
    <div class="field"><label for="uf">Contains</label><div class="input-group"><input class="input" id="uf" name="factor" type="number" step="any" min="0.001" value="${u.factor ?? ''}" ${raw(isNewUnit ? '' : 'disabled')} required><span class="addon">${p.baseUnit}</span></div>
      ${raw(isNewUnit ? '' : '<span class="hint">Fixed after creation, because stock is counted with it</span>')}</div>
    <div class="field"><label for="ub">Barcode</label><input class="input" id="ub" name="barcode" value="${u.barcode || ''}" inputmode="numeric" placeholder="Scan or type"></div>
    <div class="field"><label for="uc">Short code</label><input class="input" id="uc" name="internalCode" value="${u.internalCode || ''}" placeholder="For items without barcode"></div>
    <div class="field"><label for="um">Printed price (MRP)</label><input class="input" id="um" name="printedPrice" type="number" step="0.01" min="0.01" value="${u.printedPrice ?? ''}" placeholder="If printed on pack"></div>
    ${raw(isNewUnit ? html`<div class="field"><label for="up">Selling price (Rs)</label><input class="input" id="up" name="price" type="number" step="0.01" min="0.01"></div>` : '<div></div>')}
    <label class="switch full"><input type="checkbox" name="isSellable" ${raw(u.isSellable !== false ? 'checked' : '')}><span class="track"></span><span>Sold at the counter <span class="hint">(off = used only for buying, like a sack)</span></span></label>
    ${raw(isNewUnit ? '' : html`<label class="switch full"><input type="checkbox" name="isActive" ${raw(u.isActive ? 'checked' : '')}><span class="track"></span><span>Active</span></label>`)}
  </div>`;

  const readUnit = (f) => ({
    unitName: f.unitName.value, barcode: f.barcode.value, internalCode: f.internalCode.value,
    printedPrice: f.printedPrice.value || null, isSellable: f.isSellable.checked,
  });

  async function addUnit() {
    const ok = await modal({ title: 'Add selling unit', subtitle: `How many ${p.baseUnit} are in one of this unit?`, wide: true, submitText: 'Add unit',
      body: unitFields({}, true),
      onSubmit: (f) => api(`/products/${id}/units`, { method: 'POST', body: { ...readUnit(f), factor: Number(f.factor.value), price: f.price.value ? Number(f.price.value) : null } }) });
    if (ok) { toast('Unit added.'); load(); }
  }

  async function editUnit(u) {
    const ok = await modal({ title: `Edit unit: ${u.unitName}`, wide: true, body: unitFields(u),
      onSubmit: (f) => api(`/units/${u.id}`, { method: 'PUT', body: { ...readUnit(f), isActive: f.isActive.checked } }) });
    if (ok) { toast('Unit saved.'); load(); }
  }

  function detailBody(x) {
    return html`<div class="form-grid">
      <div class="field full"><label for="d-name">Name</label><input class="input" id="d-name" name="name" value="${x.name || ''}" required></div>
      <div class="field"><label for="d-brand">Brand</label><input class="input" id="d-brand" name="brand" value="${x.brand || ''}"></div>
      <div class="field"><label for="d-loc">Shelf location</label><input class="input" id="d-loc" name="shelfLocation" value="${x.shelfLocation || ''}" placeholder="e.g. Aisle 3, Shelf B"></div>
      <div class="field"><label for="d-cat">Category</label><select class="select" id="d-cat" name="categoryId">${raw(catOptions(x.categoryId))}</select></div>
      <div class="field"><label for="d-tax">Tax class</label><select class="select" id="d-tax" name="taxClassId">${raw(taxOptions(x.taxClassId))}</select></div>
      <div class="field"><label for="d-ro">Reorder level</label><div class="input-group"><input class="input" id="d-ro" name="reorderLevel" type="number" min="0" step="any" value="${x.reorderLevel ?? 0}"><span class="addon">${x.baseUnit}</span></div></div>
      <div class="field"><label for="d-ss">Safety stock</label><div class="input-group"><input class="input" id="d-ss" name="safetyStock" type="number" min="0" step="any" value="${x.safetyStock ?? 0}"><span class="addon">${x.baseUnit}</span></div></div>
      <div class="field"><label for="d-ts">Target stock</label><div class="input-group"><input class="input" id="d-ts" name="targetStock" type="number" min="0" step="any" value="${x.targetStock ?? 0}"><span class="addon">${x.baseUnit}</span></div></div>
      <div class="field"><label for="d-sl">Shelf life</label><div class="input-group"><input class="input" id="d-sl" name="shelfLifeDays" type="number" min="1" step="1" value="${x.shelfLifeDays ?? ''}" placeholder="Leave empty if it does not expire"><span class="addon">days</span></div></div>
    </div>`;
  }
  const readDetails = (f) => ({
    name: f.name.value, brand: f.brand.value, shelfLocation: f.shelfLocation.value, categoryId: Number(f.categoryId.value),
    taxClassId: Number(f.taxClassId.value), reorderLevel: f.reorderLevel.value, safetyStock: f.safetyStock.value,
    targetStock: f.targetStock.value, shelfLifeDays: f.shelfLifeDays.value,
  });

  async function editDetails() {
    const ok = await modal({ title: 'Edit product', subtitle: `${p.code} · counted in ${BASE[p.baseUnit]}`, wide: true, body: detailBody(p),
      onSubmit: (f) => api(`/products/${id}`, { method: 'PUT', body: { ...readDetails(f), isActive: p.isActive } }) });
    if (ok) { toast('Product saved.'); load(); }
  }

  async function toggleActive() {
    const next = !p.isActive;
    if (!next && !(await confirm('Deactivate product?', `${p.name} will no longer be sold or ordered. Its history stays.`, { confirmText: 'Deactivate', danger: true }))) return;
    try {
      await api(`/products/${id}`, { method: 'PUT', body: { ...p, brand: p.brand || '', isActive: next } });
      toast(next ? 'Product activated.' : 'Product deactivated.');
      load();
    } catch (err) { toast(err.message, 'bad'); }
  }

  async function deleteProduct() {
    if (!(await confirm('Delete product?', `${p.name} has no history, so it can be removed completely. This cannot be undone.`, { confirmText: 'Delete', danger: true }))) return;
    try {
      await api(`/products/${id}`, { method: 'DELETE' });
      toast('Product deleted.');
      location.href = '/products.html';
    } catch (err) { toast(err.message, 'bad'); }
  }

  // ---------- new product ----------
  async function renderNew() {
    if (!canEdit) { location.href = '/products.html'; return; }
    const { code } = await api('/products/next-code');
    const draft = { baseUnit: 'pc', categoryId: cats.find((c) => c.depth > 1)?.id, taxClassId: taxes[0]?.id };
    page.innerHTML = html`
      <div class="page-head"><div><h1>New product</h1><p>Choose how stock is counted, then add every unit it is sold in.</p></div>
        <div class="page-actions"><a class="btn" href="/products.html">Cancel</a><button class="btn btn-primary" id="create">Create product</button></div></div>
      <form id="new-form" class="stack" novalidate>
        <div class="form-error" id="err" hidden></div>
        <div class="card"><div class="card-head"><div><h2>Product details</h2></div></div><div class="card-body">
          <div class="form-grid" style="margin-bottom:16px">
            <div class="field"><label for="n-code">Code</label><input class="input mono" id="n-code" name="code" value="${code}" required></div>
            <div class="field"><label>Stock is counted in</label><div class="segmented" id="base" role="group">
              ${raw(Object.entries(BASE).map(([k, v]) => html`<button type="button" data-base="${k}" aria-pressed="${String(k === draft.baseUnit)}">${v}</button>`).join(''))}</div></div>
          </div>
          ${raw(detailBody(draft))}
          <label class="switch" style="margin-top:16px"><input type="checkbox" name="isLoose" id="loose"><span class="track"></span>
            <span><strong>Sold loose</strong> <span class="hint">vegetables, rice, daal: decimal quantities like 0.75 kg</span></span></label>
        </div></div>
        <div class="card"><div class="card-head"><div><h2>Selling units</h2><p>One row per way it is sold or bought. "Contains" is in the base unit above.</p></div>
          <button type="button" class="btn btn-sm" id="add-row">${raw(icon('plus'))}Add unit</button></div>
          <div class="card-body"><div class="units-editor" id="rows"></div></div></div>
      </form>`;

    const presets = { pc: ['Piece', 1], g: ['Kilogram', 1000], ml: ['Litre', 1000] };
    const addRow = (name = '', factor = '') => {
      const div = document.createElement('div');
      div.className = 'unit-row';
      div.innerHTML = html`
        <div class="field"><label>Unit name</label><input class="input" aria-label="Unit name" data-k="unitName" value="${name}" placeholder="e.g. Dozen"></div>
        <div class="field"><label>Contains</label><div class="input-group"><input class="input" aria-label="Contains" data-k="factor" type="number" step="any" min="0.001" value="${factor}"><span class="addon base-label">${draft.baseUnit}</span></div></div>
        <div class="field"><label>Barcode</label><input class="input" aria-label="Barcode" data-k="barcode" placeholder="Scan or type"></div>
        <div class="field"><label>Short code</label><input class="input" aria-label="Short code" data-k="internalCode" placeholder="e.g. TOM"></div>
        <div class="field"><label>MRP</label><input class="input" aria-label="MRP" data-k="printedPrice" type="number" step="0.01" min="0.01"></div>
        <div class="field"><label>Price (Rs)</label><input class="input" aria-label="Price" data-k="price" type="number" step="0.01" min="0.01"></div>
        <div class="row"><label class="row small" title="Sold at the counter"><input type="checkbox" class="check" aria-label="Sold at the counter" data-k="isSellable" checked>Sell</label>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-remove aria-label="Remove unit">${raw(icon('x'))}</button></div>`;
      $('#rows').append(div);
    };
    addRow(...presets.pc);
    $('#add-row').addEventListener('click', () => addRow());
    $('#rows').addEventListener('click', (e) => { if (e.target.closest('[data-remove]') && $$('.unit-row').length > 1) e.target.closest('.unit-row').remove(); });
    $$('[data-base]').forEach((b) => b.addEventListener('click', () => {
      draft.baseUnit = b.dataset.base;
      $$('[data-base]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      $$('.base-label, #new-form .addon').forEach((a) => { if (a.textContent.length <= 2) a.textContent = draft.baseUnit; });
      const first = $('.unit-row');
      if (first && $('[data-k="factor"]', first).value) {
        $('[data-k="unitName"]', first).value = presets[draft.baseUnit][0];
        $('[data-k="factor"]', first).value = presets[draft.baseUnit][1];
      }
      $('#loose').checked = draft.baseUnit !== 'pc';
    }));

    $('#create').addEventListener('click', async () => {
      const f = $('#new-form');
      const err = $('#err');
      err.hidden = true;
      const units = $$('.unit-row').map((r) => {
        const v = (k) => $(`[data-k="${k}"]`, r);
        return { unitName: v('unitName').value, factor: Number(v('factor').value), barcode: v('barcode').value, internalCode: v('internalCode').value,
          printedPrice: v('printedPrice').value || null, price: v('price').value ? Number(v('price').value) : null, isSellable: v('isSellable').checked };
      });
      const btn = $('#create');
      btn.classList.add('loading');
      try {
        const res = await api('/products', { method: 'POST', body: {
          ...readDetails(f), code: f.code.value, baseUnit: draft.baseUnit, isLoose: f.isLoose.checked, units } });
        toast('Product created.');
        location.href = `/product.html?id=${res.id}`;
      } catch (e) {
        err.innerHTML = html`${raw(icon('alertCircle'))}<span>${e.message}</span>`;
        err.hidden = false;
        scrollTo({ top: 0, behavior: 'smooth' });
      } finally { btn.classList.remove('loading'); }
    });
  }

  if (isNew) { renderNew(); return; }
  load().catch((err) => { page.innerHTML = html`<div class="card"><div class="empty">${raw(icon('alert'))}<strong>Could not load product</strong>${err.message}</div></div>`; });
})();
