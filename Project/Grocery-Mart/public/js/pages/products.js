/* global GM */
// Product list (FR-PRD-02): search by name, code or barcode; filter by category, status, stock.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, toast } = GM;
  await GM.layout.init({ title: 'Products', crumb: 'Catalog' });
  const canEdit = GM.layout.can('products.edit');
  const page = $('#page');
  const params = new URLSearchParams(location.search);
  const f = { q: params.get('q') || '', categoryId: params.get('categoryId') || '', status: params.get('status') || 'active', stock: params.get('stock') || '' };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Products</h1><p>Every product, its selling units, today's price and stock. Scan a barcode into the search box to find it.</p></div>
      <div class="page-actions">${raw(canEdit ? html`<a class="btn btn-primary" href="/product.html?new=1">${raw(icon('plus'))}New product</a>` : '')}</div>
    </div>
    <div class="grid grid-4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="toolbar">
        <div class="grow input-icon">${raw(icon('search'))}<input class="input" id="q" type="search" placeholder="Name, code or barcode…  ( / )" aria-label="Search products"></div>
        <select class="select" id="cat" style="width:230px" aria-label="Category"><option value="">All categories</option></select>
        <div class="segmented" role="group" aria-label="Stock filter">
          <button data-stock="" aria-pressed="true">All stock</button><button data-stock="low">Low</button><button data-stock="out">Out</button>
        </div>
        <select class="select" id="status" style="width:140px" aria-label="Status">
          <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
        </select>
      </div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Product</th><th>Category</th><th class="num">Price</th><th class="num">Units</th><th class="num">Sellable stock</th><th>Tax</th><th></th></tr></thead>
        <tbody id="rows"></tbody>
      </table></div>
      <div class="card-foot"><span class="muted small" id="count"></span><span class="muted small">Prices include tax</span></div>
    </div>`;

  // category dropdown, indented by depth
  const cats = await api('/categories');
  $('#cat').insertAdjacentHTML('beforeend', cats.filter((c) => c.isActive).map((c) =>
    html`<option value="${c.id}">${'   '.repeat(c.depth - 1)}${c.name} (${c.totalProducts})</option>`).join(''));
  $('#q').value = f.q; $('#cat').value = f.categoryId; $('#status').value = f.status;
  $$('[data-stock]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.stock === f.stock)));

  const STATUS = { OK: ['good', 'In stock'], LOW: ['warn', 'Low'], OUT: ['bad', 'Out'] };

  async function loadKpis() {
    const all = await api('/products?status=active');
    const value = all.reduce((a, p) => a + (p.stockValue || 0), 0);
    const card = (label, v, iconName, sub = '') => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(iconName))}</span></div><div class="kpi-value">${v}</div><div class="kpi-sub">${sub}</div></div>`;
    $('#kpis').innerHTML = [
      card('Active products', fmt.int(all.length), 'box', `${fmt.int(all.reduce((a, p) => a + p.unitCount, 0))} selling units`),
      card('Low stock', fmt.int(all.filter((p) => p.stockStatus === 'LOW').length), 'alert', 'At or below reorder level'),
      card('Out of stock', fmt.int(all.filter((p) => p.stockStatus === 'OUT').length), 'xCircle', 'No sellable batch'),
      card('Stock value', fmt.compactMoney(value), 'cash', 'At exact batch cost'),
    ].join('');
  }

  let timer;
  async function load() {
    const qs = new URLSearchParams(Object.entries(f).filter(([k, v]) => v && !(k === 'status' && v === 'active'))).toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
    try {
      const rows = await api(`/products?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`);
      $('#count').textContent = `${fmt.int(rows.length)} product${rows.length === 1 ? '' : 's'}`;
      $('#rows').innerHTML = rows.length ? rows.map((p) => {
        const [tone, text] = STATUS[p.stockStatus] || ['', p.stockStatus];
        return html`<tr class="clickable" data-id="${p.id}" tabindex="0">
          <td><div class="cell-main">${p.name}${raw(p.isActive ? '' : ' <span class="badge">Inactive</span>')}</div>
              <div class="cell-sub"><span class="mono">${p.code}</span>${p.brand ? ` · ${p.brand}` : ''}${p.isLoose ? ' · sold loose' : ''}</div></td>
          <td class="cell-sub">${p.categoryPath}</td>
          <td class="num">${raw(p.mainPrice ? html`<div class="cell-main">${fmt.money2(p.mainPrice)}</div><div class="cell-sub">per ${p.mainUnit}</div>` : '<span class="muted">No price</span>')}</td>
          <td class="num">${p.unitCount}</td>
          <td class="num"><div class="cell-main">${fmt.qty(p.stockQty, p.baseUnit)}</div><div class="cell-sub">reorder at ${fmt.qty(p.reorderLevel, p.baseUnit)}</div></td>
          <td><span class="badge ${tone}"><span class="dot"></span>${text}</span> <span class="cell-sub">${p.taxRate > 0 ? `${p.taxRate}% GST` : 'No tax'}</span></td>
          <td class="actions">${raw(icon('chevronRight', 'muted'))}</td>
        </tr>`;
      }).join('')
        : html`<tr><td colspan="7"><div class="empty">${raw(icon('box'))}<strong>No products found</strong>Try a different search or filter.</div></td></tr>`;
    } catch (err) { toast(err.message, 'bad'); }
  }

  $('#q').addEventListener('input', (e) => { f.q = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(load, 200); });
  // a barcode scanner types the code and presses Enter: open the product straight away
  $('#q').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !f.q) return;
    try {
      const hit = await api(`/products/lookup?code=${encodeURIComponent(f.q)}`);
      location.href = `/product.html?id=${hit.productId}`;
    } catch { /* not a barcode: the list already shows name matches */ }
  });
  $('#cat').addEventListener('change', (e) => { f.categoryId = e.target.value; load(); });
  $('#status').addEventListener('change', (e) => { f.status = e.target.value; load(); });
  $$('[data-stock]').forEach((b) => b.addEventListener('click', () => {
    f.stock = b.dataset.stock;
    $$('[data-stock]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    load();
  }));
  $('#rows').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.href = `/product.html?id=${tr.dataset.id}`; });
  $('#rows').addEventListener('keydown', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter') location.href = `/product.html?id=${tr.dataset.id}`; });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !e.target.closest('input, select, textarea')) { e.preventDefault(); $('#q').focus(); } });

  loadKpis().catch(() => {});
  load();
})();
