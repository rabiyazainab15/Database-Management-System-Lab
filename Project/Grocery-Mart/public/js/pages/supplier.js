/* global GM */
// One supplier: account balance (BR-13), delivery performance (FR-DSS-06), products and agreed costs,
// supply history (FR-PUR-07) and returns of stock to the supplier (FR-PUR-05).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, confirm } = GM;
  await GM.layout.init({ title: 'Supplier', crumb: 'Purchasing' });
  const page = $('#page');
  const id = Number(new URLSearchParams(location.search).get('id'));
  const big = (unit) => (unit === 'g' ? { label: 'kg', f: 1000 } : unit === 'ml' ? { label: 'L', f: 1000 } : { label: 'pc', f: 1 });
  let s;
  let tab = 'products';

  async function load() {
    s = await api(`/suppliers/${id}`);
    $('.crumbs strong').textContent = s.name;
    document.title = `${s.name} · Grocery Mart`;
    render();
  }

  function render() {
    const tone = (pct) => (pct >= 90 ? 'good' : pct >= 75 ? 'warn' : 'bad');
    const kpi = (label, value, ic, sub) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(ic))}</span></div><div class="kpi-value" style="font-size:22px">${value}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
    page.innerHTML = html`
      <div class="page-head">
        <div class="prod-head"><div class="prod-icon">${raw(icon('truck'))}</div>
          <div><h1>${s.name}</h1>
            <p>${[s.contactPerson, s.phone, s.email].filter(Boolean).join(' · ') || 'No contact details'}${s.address ? ` · ${s.address}` : ''}</p>
            <div class="badges">${raw(s.isActive ? '<span class="badge good"><span class="dot"></span>Active</span>' : '<span class="badge">Inactive</span>')}
              <span class="badge">Delivers in ${s.leadTimeDays} days</span><span class="badge">Pay within ${s.paymentTermsDays} days</span></div></div></div>
        <div class="page-actions">
          <a class="btn" href="/suppliers.html">${raw(icon('chevronLeft'))}All suppliers</a>
          <button class="btn" id="edit">${raw(icon('edit'))}Edit</button>
          <button class="btn" id="return">Return stock</button>
          ${raw(GM.layout.can('supplier_payments.manage') && s.balance > 0 ? html`<button class="btn" id="paybtn">${raw(icon('cash'))}Record payment</button>` : '')}
          <a class="btn btn-primary" href="/purchase-order.html?new=1&supplier=${s.id}">${raw(icon('plus'))}New order</a>
        </div>
      </div>
      <div class="grid grid-4" style="margin-bottom:16px">
        ${raw(kpi('Balance owed', fmt.money(s.balance), 'cash', s.overdue > 0 ? html`<span class="badge bad">${fmt.money(s.overdue)} overdue</span>` : s.nextDue ? html`Next due ${fmt.date(s.nextDue)}` : 'Nothing due'))}
        ${raw(kpi('On-time deliveries', s.deliveries ? fmt.pct(s.onTimePct) : '—', 'clock', s.deliveries ? html`<span class="badge ${tone(s.onTimePct)}">${s.onTime} of ${s.deliveries}</span> · avg ${fmt.num(s.avgLead)} days` : 'No deliveries yet'))}
        ${raw(kpi('Rejected for quality', s.deliveries ? fmt.pct(s.rejectedPct || 0, 2) : '—', 'xCircle', html`${fmt.num(s.qtyRejected)} of ${fmt.num(s.qtyReceived)} units received`))}
        ${raw(kpi('Account', fmt.compactMoney(s.grnTotal), 'receipt', html`delivered · ${fmt.compactMoney(s.paid)} paid · ${fmt.compactMoney(s.returnCredits)} credits`))}
      </div>
      <div class="card">
        <div class="tabs" id="tabs">
          <button class="tab" data-tab="products">Products<span class="count">${s.products.length}</span></button>
          <button class="tab" data-tab="history">Supply history<span class="count">${s.history.length}</span></button>
        </div>
        <div id="body"></div>
      </div>`;
    $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; showTab(); } });
    $('#edit').addEventListener('click', edit);
    $('#return').addEventListener('click', returnStock);
    if ($('#paybtn')) $('#paybtn').addEventListener('click', async () => {
      if (await GM.recordSupplierPayment([{ id: s.id, name: s.name, balance: s.balance, overdue: s.overdue }], s.id)) load();
    });
    showTab();
  }

  function showTab() {
    $$('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    if (tab === 'products') products(); else history();
  }

  function products() {
    const perBig = (v, unit) => { const u = big(unit); return `${fmt.money2(v * u.f)} / ${u.label}`; };
    $('#body').innerHTML = html`
      <div class="toolbar"><span class="muted small grow">Agreed cost per purchase unit. "Best price" means no other supplier is cheaper for that product.</span>
        <button class="btn btn-sm" id="add-prod">${raw(icon('plus'))}Add product</button></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Product</th><th>Buys as</th><th class="num">Agreed cost</th><th class="num">Cost per unit</th><th class="num">Order limits</th><th class="num">Our stock</th><th class="actions"></th></tr></thead>
        <tbody>${raw(s.products.length ? s.products.map((p) => html`<tr>
          <td><a class="cell-main" href="/product.html?id=${p.productId}">${p.name}</a><div class="cell-sub mono">${p.code}</div></td>
          <td>${p.unitName}<div class="cell-sub">= ${fmt.qty(p.factor, p.unit)}</div></td>
          <td class="num cell-main">${fmt.money2(p.unitCost)}</td>
          <td class="num">${perBig(p.costPerBase, p.unit)}<div class="cell-sub">${raw(p.supplierCount > 1
            ? (p.costPerBase <= p.bestCostPerBase + 1e-9 ? '<span class="badge good">Best price</span>' : html`${fmt.pct(((p.costPerBase / p.bestCostPerBase) - 1) * 100)} above best`) : 'only supplier')}</div></td>
          <td class="num">${fmt.num(p.minOrder)}${p.maxOrder ? `–${fmt.num(p.maxOrder)}` : '+'}</td>
          <td class="num">${fmt.qty(p.stockQty, p.unit)} <span class="badge ${p.stockStatus === 'OK' ? 'good' : p.stockStatus === 'LOW' ? 'warn' : 'bad'}">${p.stockStatus === 'OK' ? 'OK' : p.stockStatus === 'LOW' ? 'Low' : 'Out'}</span></td>
          <td class="actions"><button class="btn btn-ghost btn-sm" data-edit="${p.productId}">${raw(icon('edit'))}Edit</button>
            <button class="btn btn-ghost btn-sm btn-icon" data-remove="${p.productId}" aria-label="Stop buying ${p.name} here">${raw(icon('x'))}</button></td></tr>`).join('')
          : html`<tr><td colspan="7"><div class="empty">No products yet. Add what this supplier delivers.</div></td></tr>`)}</tbody></table></div>`;
    $('#add-prod').addEventListener('click', () => editProduct(null));
    $$('[data-edit]').forEach((b) => b.addEventListener('click', () => editProduct(s.products.find((p) => p.productId === Number(b.dataset.edit)))));
    $$('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
      const p = s.products.find((x) => x.productId === Number(b.dataset.remove));
      if (!(await confirm('Stop buying here?', `${s.name} will no longer be offered for ${p.name}. Past orders stay.`, { confirmText: 'Remove', danger: true }))) return;
      try { await api(`/suppliers/${id}/products/${p.productId}`, { method: 'DELETE' }); toast('Removed.'); load(); } catch (err) { toast(err.message, 'bad'); }
    }));
  }

  async function editProduct(p) {
    const all = p ? null : await api('/products?status=active');
    const list = p ? null : all.filter((x) => !s.products.some((sp) => sp.productId === x.id));
    let units = [];
    const loadUnits = async (productId) => { units = (await api(`/products/${productId}`)).units.filter((u) => u.isActive); };
    await loadUnits(p ? p.productId : list[0].id);
    const unitOptions = (sel) => units.map((u) => html`<option value="${u.id}" ${raw(u.id === sel ? 'selected' : '')}>${u.unitName} (= ${u.factor})</option>`).join('');
    const ok = await modal({
      title: p ? `${p.name} from ${s.name}` : 'Add a product', submitText: p ? 'Save' : 'Add product',
      body: html`${raw(p ? '' : html`<div class="field"><label for="sp-p">Product</label><select class="select" id="sp-p" name="productId">${raw(list.map((x) => html`<option value="${x.id}">${x.name} (${x.code})</option>`).join(''))}</select></div>`)}
        <div class="form-grid">
          <div class="field"><label for="sp-u">Bought as</label><select class="select" id="sp-u" name="unitId">${raw(unitOptions(p ? p.unitId : units[units.length - 1]?.id))}</select></div>
          <div class="field"><label for="sp-c">Agreed cost (Rs)</label><input class="input" id="sp-c" name="unitCost" type="number" step="0.01" min="0.01" value="${p ? p.unitCost : ''}" required></div>
          <div class="field"><label for="sp-min">Minimum order</label><input class="input" id="sp-min" name="minOrder" type="number" step="any" min="0.001" value="${p ? p.minOrder : 1}"></div>
          <div class="field"><label for="sp-max">Maximum they can supply</label><input class="input" id="sp-max" name="maxOrder" type="number" step="any" min="0.001" value="${p && p.maxOrder ? p.maxOrder : ''}" placeholder="No limit"></div>
        </div>`,
      onSubmit: (f) => {
        const body = { unitId: Number(f.unitId.value), unitCost: f.unitCost.value, minOrder: f.minOrder.value, maxOrder: f.maxOrder.value || null };
        return p ? api(`/suppliers/${id}/products/${p.productId}`, { method: 'PUT', body })
          : api(`/suppliers/${id}/products`, { method: 'POST', body: { ...body, productId: Number(f.productId.value) } });
      },
    });
    if (ok) { toast('Saved.'); load(); }
  }
  // when the product changes in the "Add a product" dialog, reload its units
  document.addEventListener('change', async (e) => {
    if (e.target.id !== 'sp-p') return;
    const u = (await api(`/products/${e.target.value}`)).units.filter((x) => x.isActive);
    $('#sp-u').innerHTML = u.map((x) => html`<option value="${x.id}">${x.unitName} (= ${x.factor})</option>`).join('');
    $('#sp-u').value = u[u.length - 1]?.id;
  });

  function history() {
    const KIND = { ORDER: ['info', 'receipt', 'Order'], DELIVERY: ['good', 'truck', 'Delivery'], RETURN: ['warn', 'refresh', 'Return'], PAYMENT: ['brand', 'cash', 'Payment'] };
    $('#body').innerHTML = s.history.length ? html`<ul class="list">${raw(s.history.map((h) => {
      const [tone, ic, label] = KIND[h.kind];
      const link = h.kind === 'ORDER' ? `/purchase-order.html?id=${h.refId}` : null;
      const status = h.kind === 'DELIVERY' ? (h.status === 'ON_TIME' ? '<span class="badge good">On time</span>' : '<span class="badge warn">Late</span>')
        : h.kind === 'ORDER' ? `<span class="badge">${h.status.toLowerCase()}</span>` : h.kind === 'PAYMENT' ? `<span class="badge">${h.status.replace('_', ' ').toLowerCase()}</span>` : '';
      return html`<li><span class="status-icon ${tone}">${raw(icon(ic))}</span>
        <div class="grow"><div class="title">${raw(link ? html`<a href="${link}">${h.label}</a>` : html`${h.label}`)}</div><div class="meta">${label} · ${fmt.dateTime(h.time)}</div></div>
        ${raw(status)}<strong class="tabular" style="min-width:110px;text-align:right">${h.kind === 'PAYMENT' || h.kind === 'RETURN' ? '−' : ''}${fmt.money(h.amount)}</strong></li>`;
    }).join(''))}</ul>` : '<div class="empty">No orders, deliveries or payments yet.</div>';
  }

  async function edit() {
    const ok = await modal({ title: `Edit ${s.name}`, wide: true,
      body: GM.supplierForm(s) + html`<label class="switch"><input type="checkbox" name="isActive" ${raw(s.isActive ? 'checked' : '')}><span class="track"></span><span><strong>Active</strong> <span class="hint">Inactive suppliers cannot get new orders</span></span></label>`,
      onSubmit: (f) => api(`/suppliers/${id}`, { method: 'PUT', body: { ...GM.readSupplierForm(f), isActive: f.isActive.checked } }) });
    if (ok) { toast('Supplier saved.'); load(); }
  }

  async function returnStock() {
    const batches = await api(`/suppliers/${id}/batches`);
    if (!batches.length) { toast('No stock from this supplier to return.', 'bad'); return; }
    const ok = await modal({
      title: `Return stock to ${s.name}`, wide: true, submitText: 'Return and credit', danger: true,
      subtitle: 'Stock goes down, and the amount we owe goes down by the batch cost (FR-PUR-05).',
      body: html`<div class="field"><label for="r-reason">Reason</label><input class="input" id="r-reason" name="reason" placeholder="e.g. Damaged packaging, near expiry" required></div>
        <div class="table-wrap" style="max-height:320px;border:1px solid var(--border);border-radius:var(--radius)"><table class="table compact">
          <thead><tr><th>Batch</th><th>Expiry</th><th class="num">In stock</th><th class="num" style="width:150px">Return</th></tr></thead>
          <tbody>${raw(batches.map((b) => { const u = big(b.unit); return html`<tr>
            <td><div class="cell-main">${b.name}</div><div class="cell-sub mono">B-${b.id} · GRN-${b.grnId}</div></td>
            <td>${b.expiry ? fmt.date(b.expiry) : '—'}${raw(b.daysLeft !== null && b.daysLeft < 0 ? ' <span class="badge bad">Expired</span>' : '')}</td>
            <td class="num">${fmt.num(b.qty / u.f)} ${u.label}</td>
            <td class="num"><div class="input-group"><input class="input" data-rb="${b.id}" data-f="${u.f}" type="number" min="0" max="${b.qty / u.f}" step="any" placeholder="0" style="height:34px;text-align:right" aria-label="Return quantity for ${b.name}"><span class="addon">${u.label}</span></div></td></tr>`; }).join(''))}</tbody>
        </table></div>`,
      onSubmit: (f) => {
        const lines = $$('[data-rb]', f).filter((i) => Number(i.value) > 0).map((i) => ({ batchId: Number(i.dataset.rb), qty: Number(i.value) * Number(i.dataset.f) }));
        if (!lines.length) throw new Error('Type a quantity for at least one batch.');
        return api(`/suppliers/${id}/returns`, { method: 'POST', body: { reason: f.reason.value, lines } });
      },
    });
    if (ok) { toast('Stock returned. Supplier balance reduced.'); load(); }
  }

  load().catch((err) => { page.innerHTML = html`<div class="card"><div class="empty">${raw(icon('alert'))}<strong>Could not load supplier</strong>${err.message}</div></div>`; });
})();
