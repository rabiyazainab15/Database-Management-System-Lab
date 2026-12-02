/* global GM */
// One purchase order: lines and what has arrived, deliveries (GRNs), receive / close / cancel.
// Also the "New order" screen (?new=1&supplier=ID) with suggested quantities (FR-DSS-02).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, confirm } = GM;
  const params = new URLSearchParams(location.search);
  const isNew = params.has('new');
  await GM.layout.init({ title: isNew ? 'New order' : 'Purchase order', crumb: 'Purchasing' });
  const canReceive = GM.layout.can('grn.receive');
  const canOrder = GM.layout.can('purchasing.manage');
  const page = $('#page');
  const STATUS = { SENT: ['info', 'Sent'], PARTIAL: ['warn', 'Part delivered'], RECEIVED: ['good', 'Received'], CLOSED: ['', 'Closed short'], CANCELLED: ['', 'Cancelled'], DRAFT: ['', 'Draft'] };
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // ---------------- new order ----------------
  async function newOrder() {
    const suppliers = (await api('/suppliers')).filter((s) => s.isActive);
    let supplierId = Number(params.get('supplier')) || suppliers[0]?.id;
    page.innerHTML = html`
      <div class="page-head"><div><h1>New purchase order</h1><p>Products below their reorder level are ticked with a suggested quantity: target stock − usable stock − already on order.</p></div>
        <div class="page-actions"><a class="btn" href="/purchase-orders.html">Cancel</a><button class="btn btn-primary" id="create">Send order</button></div></div>
      <div class="card" style="margin-bottom:16px"><div class="card-body"><div class="form-grid">
        <div class="field"><label for="sup">Supplier</label><select class="select" id="sup">${raw(suppliers.map((s) => html`<option value="${s.id}" ${raw(s.id === supplierId ? 'selected' : '')}>${s.name}</option>`).join(''))}</select></div>
        <div class="field"><label>Expected delivery</label><div class="input" id="expected" style="display:flex;align-items:center;background:var(--surface-2)"></div></div>
      </div></div></div>
      <div class="card">
        <div class="table-wrap"><table class="table">
          <thead><tr><th style="width:40px"></th><th>Product</th><th class="num">Our stock</th><th class="num">On order</th><th>Buy as</th><th class="num" style="width:150px">Quantity</th><th class="num">Cost each</th><th class="num">Line total</th></tr></thead>
          <tbody id="lines"></tbody></table></div>
        <div class="card-foot"><span class="muted small" id="summary"></span><strong id="total" class="tabular" style="font-size:18px"></strong></div>
      </div>`;

    let items = [];
    const loadSupplier = async () => {
      const sup = suppliers.find((s) => s.id === supplierId);
      const d = new Date(); d.setDate(d.getDate() + sup.leadTime);
      $('#expected').textContent = `${fmt.date(ymd(d))} (${sup.leadTime} days lead time)`;
      items = await api(`/purchase-orders/suggest/${supplierId}`);
      $('#lines').innerHTML = items.length ? items.map((it, i) => html`<tr data-i="${i}">
        <td><input type="checkbox" class="check" data-pick ${raw(it.needsOrder ? 'checked' : '')} aria-label="Order ${it.name}"></td>
        <td><div class="cell-main">${it.name}</div><div class="cell-sub">${raw(it.needsOrder ? '<span class="badge warn">Below reorder level</span>' : html`<span class="mono">${it.code}</span>`)}</div></td>
        <td class="num">${fmt.qty(it.stockQty, it.unit)}<div class="cell-sub">reorder at ${fmt.qty(it.reorderLevel, it.unit)}</div></td>
        <td class="num">${it.onOrderQty > 0 ? fmt.qty(it.onOrderQty, it.unit) : '—'}</td>
        <td>${it.unitName}<div class="cell-sub">= ${fmt.qty(it.factor, it.unit)}</div></td>
        <td class="num"><input class="input" data-qty type="number" min="${it.minOrder}" ${raw(it.maxOrder ? `max="${it.maxOrder}"` : '')} step="1" value="${it.suggestedQty || it.minOrder}" style="height:34px;text-align:right" aria-label="Quantity of ${it.name}"></td>
        <td class="num">${fmt.money2(it.unitCost)}</td>
        <td class="num cell-main line-total"></td></tr>`).join('')
        : html`<tr><td colspan="8"><div class="empty">This supplier has no products yet. Add some on the supplier page.</div></td></tr>`;
      recalc();
    };
    const recalc = () => {
      let total = 0, n = 0;
      $$('#lines tr[data-i]').forEach((tr) => {
        const it = items[Number(tr.dataset.i)];
        const on = $('[data-pick]', tr).checked;
        const q = Number($('[data-qty]', tr).value) || 0;
        $('.line-total', tr).textContent = on ? fmt.money(q * it.unitCost) : '—';
        tr.style.opacity = on ? 1 : 0.55;
        if (on) { total += q * it.unitCost; n++; }
      });
      $('#total').textContent = fmt.money(total);
      $('#summary').textContent = `${n} item${n === 1 ? '' : 's'} selected`;
    };
    $('#sup').addEventListener('change', (e) => { supplierId = Number(e.target.value); loadSupplier(); });
    $('#lines').addEventListener('input', recalc);
    $('#lines').addEventListener('change', recalc);
    $('#create').addEventListener('click', async () => {
      const lines = $$('#lines tr[data-i]').filter((tr) => $('[data-pick]', tr).checked).map((tr) => {
        const it = items[Number(tr.dataset.i)];
        return { unitId: it.unitId, qty: Number($('[data-qty]', tr).value) };
      });
      if (!lines.length) { toast('Tick at least one product.', 'bad'); return; }
      const btn = $('#create');
      btn.classList.add('loading');
      try {
        const res = await api('/purchase-orders', { method: 'POST', body: { supplierId, lines } });
        toast('Order sent.');
        location.href = `/purchase-order.html?id=${res.id}`;
      } catch (err) { toast(err.message, 'bad'); btn.classList.remove('loading'); }
    });
    loadSupplier();
  }

  // ---------------- one order ----------------
  const id = Number(params.get('id'));
  let po;
  async function load() {
    po = await api(`/purchase-orders/${id}`);
    $('.crumbs strong').textContent = `PO-${po.id}`;
    document.title = `PO-${po.id} · Grocery Mart`;
    const [tone, text] = STATUS[po.status];
    const open = ['SENT', 'PARTIAL'].includes(po.status);
    const late = open && po.expectedDate < ymd(new Date());
    const total = po.lines.reduce((a, l) => a + l.ordered * l.unitCost, 0);
    const owed = po.grns.reduce((a, g) => a + g.amount, 0);
    page.innerHTML = html`
      <div class="page-head">
        <div><h1>PO-${po.id} <span class="badge ${tone}" style="vertical-align:middle">${text}</span>${raw(late ? ' <span class="badge bad" style="vertical-align:middle">Late</span>' : '')}</h1>
          <p><a href="/supplier.html?id=${po.supplierId}">${po.supplier}</a> · ordered ${fmt.date(po.orderDate)} by ${po.createdBy} · expected ${fmt.date(po.expectedDate)}</p></div>
        <div class="page-actions">
          <a class="btn" href="/purchase-orders.html">${raw(icon('chevronLeft'))}All orders</a>
          ${raw(canOrder && po.status === 'SENT' && !po.grns.length ? html`<button class="btn btn-danger" id="cancel">Cancel order</button>` : '')}
          ${raw(canOrder && po.status === 'PARTIAL' ? html`<button class="btn" id="close">Close short</button>` : '')}
          ${raw(canReceive && open ? html`<button class="btn btn-primary" id="receive">${raw(icon('truck'))}Receive delivery</button>` : '')}
        </div>
      </div>
      <div class="grid grid-4" style="margin-bottom:16px">
        ${raw([['Order value', fmt.money(total), 'receipt', `${po.lines.length} items`],
               ['Delivered value', fmt.money(owed), 'truck', 'Added to what we owe (FR-PUR-04)'],
               ['Deliveries', String(po.grns.length), 'layers', po.grns.length ? `last ${fmt.dateTime(po.grns[po.grns.length - 1].receivedAt)}` : 'Nothing yet'],
               ['Supplier', po.supplier, 'clock', `${po.leadTime}-day lead time`]]
          .map(([l, v, ic, sub]) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${l}</span><span class="kpi-icon">${raw(icon(ic))}</span></div><div class="kpi-value" style="font-size:20px">${v}</div><div class="kpi-sub">${sub}</div></div>`).join(''))}
      </div>
      <div class="card" style="margin-bottom:16px">
        <div class="card-head"><div><h2>Items</h2><p>Quantities in purchase units</p></div></div>
        <div class="card-body flush"><div class="table-wrap"><table class="table">
          <thead><tr><th>Product</th><th class="num">Ordered</th><th style="width:200px">Arrived</th><th class="num">Accepted</th><th class="num">Rejected</th><th class="num">Cost each</th><th class="num">Value</th></tr></thead>
          <tbody>${raw(po.lines.map((l) => { const pct = Math.min(100, (l.received / l.ordered) * 100); return html`<tr>
            <td><div class="cell-main">${l.name}</div><div class="cell-sub">${l.unitName} = ${fmt.qty(l.factor, l.unit)}</div></td>
            <td class="num">${fmt.num(l.ordered)}</td>
            <td><div class="row between small"><span>${fmt.num(l.received)} of ${fmt.num(l.ordered)}</span><span class="muted">${pct.toFixed(0)}%</span></div><div class="bar ${pct < 100 && po.status === 'CLOSED' ? 'warn' : ''}" style="margin-top:4px"><span style="width:${pct}%"></span></div></td>
            <td class="num">${fmt.num(l.accepted)}</td>
            <td class="num">${raw(l.rejected > 0 ? html`<span class="badge bad">${fmt.num(l.rejected)}</span>` : '—')}</td>
            <td class="num">${fmt.money2(l.unitCost)}</td><td class="num cell-main">${fmt.money(l.ordered * l.unitCost)}</td></tr>`; }).join(''))}</tbody>
        </table></div></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>Deliveries (GRN)</h2><p>Each delivery records what really arrived. Only accepted items are paid for.</p></div></div>
        <div class="card-body flush">${raw(po.grns.length ? html`<ul class="list">${raw(po.grns.map((g) => html`<li>
          <span class="status-icon good">${raw(icon('truck'))}</span>
          <div class="grow"><div class="title">GRN-${g.id}${g.invoiceNo ? ` · invoice ${g.invoiceNo}` : ''}</div><div class="meta">${g.summary}</div><div class="meta">${fmt.dateTime(g.receivedAt)} · received by ${g.receivedBy}</div></div>
          ${raw(g.rejected > 0 ? html`<span class="badge bad">${fmt.num(g.rejected)} rejected</span>` : '')}<strong class="tabular">${fmt.money(g.amount)}</strong></li>`).join(''))}</ul>`
          : '<div class="empty">No delivery yet.</div>')}</div>
      </div>`;

    if ($('#receive')) $('#receive').addEventListener('click', receive);
    if ($('#close')) $('#close').addEventListener('click', async () => {
      if (!(await confirm('Close this order short?', 'The rest will not be delivered. Nothing is owed for it.', { confirmText: 'Close order' }))) return;
      try { await api(`/purchase-orders/${id}/close`, { method: 'POST' }); toast('Order closed.'); load(); } catch (err) { toast(err.message, 'bad'); }
    });
    if ($('#cancel')) $('#cancel').addEventListener('click', async () => {
      if (!(await confirm('Cancel this order?', 'The supplier should not deliver it.', { confirmText: 'Cancel order', danger: true }))) return;
      try { await api(`/purchase-orders/${id}/cancel`, { method: 'POST' }); toast('Order cancelled.'); load(); } catch (err) { toast(err.message, 'bad'); }
    });
  }

  async function receive() {
    const todo = po.lines.filter((l) => l.received < l.ordered);
    const ok = await modal({
      title: `Receive delivery for PO-${po.id}`, width: 940, submitText: 'Save delivery',
      subtitle: 'Type what actually arrived. Rejected items (damaged, wrong) are not added to stock or paid for.',
      body: html`<div class="field"><label for="inv">Supplier invoice number</label><input class="input" id="inv" name="invoiceNo" placeholder="Optional"></div>
        <div class="table-wrap" style="border:1px solid var(--border);border-radius:var(--radius)"><table class="table compact">
          <thead><tr><th>Product</th><th class="num">Still due</th><th class="num">Arrived</th><th class="num">Accepted</th><th>Reason if rejected</th><th>Expiry</th></tr></thead>
          <tbody>${raw(todo.map((l) => {
            const exp = new Date(); exp.setDate(exp.getDate() + (l.shelfLife || 0));
            return html`<tr data-line="${l.id}">
              <td><div class="cell-main">${l.name}</div><div class="cell-sub">${l.unitName}</div></td>
              <td class="num">${fmt.num(l.ordered - l.received)}</td>
              <td class="num"><input class="input" data-k="received" type="number" min="0" max="${l.ordered - l.received}" step="any" value="${l.ordered - l.received}" style="width:90px;height:34px;text-align:right" aria-label="Arrived ${l.name}"></td>
              <td class="num"><input class="input" data-k="accepted" type="number" min="0" step="any" value="${l.ordered - l.received}" style="width:90px;height:34px;text-align:right" aria-label="Accepted ${l.name}"></td>
              <td><input class="input" data-k="reason" placeholder="e.g. Damaged" style="height:34px" aria-label="Rejection reason ${l.name}"></td>
              <td>${raw(l.shelfLife ? html`<input class="input" data-k="expiry" type="date" value="${ymd(exp)}" style="height:34px" aria-label="Expiry ${l.name}">` : '<span class="muted small">Does not expire</span>')}</td></tr>`;
          }).join(''))}</tbody></table></div>`,
      onSubmit: (f) => {
        const lines = $$('tr[data-line]', f).map((tr) => {
          const v = (k) => $(`[data-k="${k}"]`, tr);
          return { poLineId: Number(tr.dataset.line), received: Number(v('received').value) || 0, accepted: v('accepted').value,
            rejectionReason: v('reason').value, expiryDate: v('expiry') ? v('expiry').value : null };
        });
        return api(`/purchase-orders/${id}/receive`, { method: 'POST', body: { invoiceNo: f.invoiceNo.value, lines } });
      },
    });
    if (ok) { toast('Delivery saved. New batches are in stock.'); load(); }
  }
  // when "arrived" changes, keep "accepted" in step unless the user already changed it
  document.addEventListener('input', (e) => {
    if (e.target.dataset.k !== 'received') return;
    const acc = $('[data-k="accepted"]', e.target.closest('tr'));
    if (!acc.dataset.touched) acc.value = e.target.value;
  });
  document.addEventListener('input', (e) => { if (e.target.dataset.k === 'accepted') e.target.dataset.touched = '1'; });

  if (isNew) { if (!canOrder) { location.href = '/purchase-orders.html'; return; } newOrder(); return; }
  load().catch((err) => { page.innerHTML = html`<div class="card"><div class="empty">${raw(icon('alert'))}<strong>Could not load order</strong>${err.message}</div></div>`; });
})();
