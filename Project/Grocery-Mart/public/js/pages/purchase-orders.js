/* global GM */
// Purchase orders list (FR-PUR-02): open, late, received, closed and cancelled orders.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, toast } = GM;
  await GM.layout.init({ title: 'Purchase orders', crumb: 'Purchasing' });
  const page = $('#page');
  let state = new URLSearchParams(location.search).get('status') || 'open';
  const STATUS = { SENT: ['info', 'Sent'], PARTIAL: ['warn', 'Part delivered'], RECEIVED: ['good', 'Received'], CLOSED: ['', 'Closed short'], CANCELLED: ['', 'Cancelled'], DRAFT: ['', 'Draft'] };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Purchase orders</h1><p>Order from a supplier, then record each delivery (GRN) against the order. Each accepted line becomes a stock batch with its own expiry and cost.</p></div>
      <div class="page-actions"><a class="btn btn-primary" href="/purchase-order.html?new=1">${raw(icon('plus'))}New order</a></div>
    </div>
    <div class="card">
      <div class="tabs" id="tabs"></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Order</th><th>Supplier</th><th>Ordered</th><th>Expected</th><th class="num">Items</th><th class="num">Value</th><th>Status</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div>
    </div>`;

  async function load() {
    $('#rows').innerHTML = '<tr><td colspan="8"><div class="skeleton" style="height:200px"></div></td></tr>';
    const q = state === 'all' ? '' : `?status=${state}`;
    const { rows, counts } = await api(`/purchase-orders${q}`);
    $('#tabs').innerHTML = [['open', 'Open', counts.open], ['RECEIVED', 'Received', counts.received], ['CLOSED', 'Closed short', null], ['CANCELLED', 'Cancelled', null], ['all', 'All', counts.total]]
      .map(([k, l, n]) => html`<button class="tab" data-s="${k}" aria-selected="${String(k === state)}">${l}${raw(n !== null ? html`<span class="count">${fmt.int(n)}</span>` : '')}</button>`).join('');
    $('#rows').innerHTML = rows.length ? rows.map((po) => {
      const [tone, text] = STATUS[po.status];
      return html`<tr class="clickable" data-id="${po.id}">
        <td class="cell-main mono">PO-${po.id}</td><td>${po.supplier}</td><td>${fmt.date(po.orderDate)}</td>
        <td>${fmt.date(po.expectedDate)}${raw(po.isLate ? ' <span class="badge bad">Late</span>' : '')}</td>
        <td class="num">${po.lineCount}</td><td class="num cell-main">${fmt.money(po.total)}</td>
        <td><span class="badge ${tone}">${text}</span>${raw(po.deliveries ? html` <span class="cell-sub">${po.deliveries} GRN</span>` : '')}</td>
        <td class="actions">${raw(icon('chevronRight', 'muted'))}</td></tr>`;
    }).join('') : html`<tr><td colspan="8"><div class="empty">${raw(icon('receipt'))}<strong>No orders here</strong>${state === 'open' ? 'Everything ordered has arrived.' : ''}</div></td></tr>`;
  }

  $('#tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-s]');
    if (!t) return;
    state = t.dataset.s;
    history.replaceState(null, '', state === 'open' ? location.pathname : `?status=${state}`);
    load();
  });
  $('#rows').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.href = `/purchase-order.html?id=${tr.dataset.id}`; });
  load().catch((err) => toast(err.message, 'bad'));
  void $$;
})();
