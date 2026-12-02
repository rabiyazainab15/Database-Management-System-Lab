/* global GM */
// Supplier list (FR-PUR-01): contact, terms, lead time, balance owed and on-time delivery.
(async () => {
  const { $, icon, html, raw, api, fmt, modal, toast } = GM;
  await GM.layout.init({ title: 'Suppliers', crumb: 'Purchasing' });
  const page = $('#page');

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Suppliers</h1><p>Who supplies what, what we owe them, and how reliable their deliveries are.</p></div>
      <div class="page-actions"><a class="btn" href="/purchase-orders.html">${raw(icon('receipt'))}Purchase orders</a>
        <button class="btn btn-primary" id="new">${raw(icon('plus'))}New supplier</button></div>
    </div>
    <div class="grid grid-4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Supplier</th><th class="num">Products</th><th class="num">Lead time</th><th class="num">On time</th><th class="num">Rejected</th><th class="num">Balance owed</th><th>Next payment</th><th></th></tr></thead>
      <tbody id="rows"><tr><td colspan="8"><div class="skeleton" style="height:200px"></div></td></tr></tbody></table></div></div>`;

  const rows = await api('/suppliers');
  const owed = rows.reduce((a, s) => a + s.balance, 0);
  const overdue = rows.reduce((a, s) => a + s.overdue, 0);
  const card = (label, v, ic, sub) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(ic))}</span></div><div class="kpi-value">${v}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
  $('#kpis').innerHTML = [
    card('Active suppliers', rows.filter((s) => s.isActive).length, 'truck', `${rows.reduce((a, s) => a + s.openOrders, 0)} open orders`),
    card('Total owed', fmt.compactMoney(owed), 'cash', 'GRNs − returns − payments (BR-13)'),
    card('Overdue', fmt.compactMoney(overdue), 'alert', overdue > 0 ? '<span class="badge bad">Pay soon</span>' : 'Nothing overdue'),
    card('Average on-time', fmt.pct(rows.filter((s) => s.deliveries).reduce((a, s, _, arr) => a + s.onTimePct / arr.length, 0)), 'clock', 'Across all deliveries'),
  ].join('');

  const tone = (pct) => (pct >= 90 ? 'good' : pct >= 75 ? 'warn' : 'bad');
  $('#rows').innerHTML = rows.map((s) => html`<tr class="clickable" data-id="${s.id}">
    <td><div class="cell-main">${s.name}${raw(s.isActive ? '' : ' <span class="badge">Inactive</span>')}</div><div class="cell-sub">${s.contactPerson || ''}${s.phone ? ` · ${s.phone}` : ''}</div></td>
    <td class="num">${s.products}</td>
    <td class="num">${s.leadTime} days<div class="cell-sub">pays in ${s.paymentTerms} days</div></td>
    <td class="num">${raw(s.deliveries ? html`<span class="badge ${tone(s.onTimePct)}">${fmt.pct(s.onTimePct)}</span><div class="cell-sub">${s.deliveries} deliveries</div>` : '<span class="muted">—</span>')}</td>
    <td class="num">${s.deliveries ? fmt.pct(s.rejectedPct || 0, 2) : '—'}</td>
    <td class="num cell-main">${fmt.money(s.balance)}${raw(s.overdue > 0 ? html`<div class="cell-sub" style="color:var(--bad)">${fmt.money(s.overdue)} overdue</div>` : '')}</td>
    <td>${s.nextDue ? fmt.date(s.nextDue) : '—'}</td>
    <td class="actions">${raw(icon('chevronRight', 'muted'))}</td></tr>`).join('');
  $('#rows').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.href = `/supplier.html?id=${tr.dataset.id}`; });

  $('#new').addEventListener('click', async () => {
    const res = await modal({ title: 'New supplier', wide: true, submitText: 'Create supplier', body: GM.supplierForm({}),
      onSubmit: (f) => api('/suppliers', { method: 'POST', body: GM.readSupplierForm(f) }) });
    if (res) { toast('Supplier created.'); location.href = `/supplier.html?id=${res.id}`; }
  });
})();
