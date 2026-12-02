/* global GM */
// Bills & returns: find a bill, reprint it (FR-POS-10), take items back (FR-RET-01..05),
// or cancel a paid bill with a manager's approval (FR-POS-09).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast } = GM;
  await GM.layout.init({ title: 'Bills & returns', crumb: 'Sales' });
  const canReturn = GM.layout.can('pos.return');
  const page = $('#page');
  let open = null;

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Bills & returns</h1><p>Find a bill by number or customer phone to reprint it, take items back, or cancel it. Refunds use the price actually paid.</p></div>
      <div class="page-actions"><a class="btn btn-primary" href="/pos.html">${raw(icon('scan'))}Back to billing</a></div>
    </div>
    <div class="grid grid-3">
      <div class="card">
        <div class="toolbar"><div class="grow input-icon">${raw(icon('search'))}<input class="input" id="q" placeholder="Bill number or phone…" aria-label="Find bill"></div></div>
        <ul class="list" id="list" style="max-height:640px;overflow-y:auto"></ul>
      </div>
      <div class="card span-2" id="detail"><div class="empty">${raw(icon('receipt'))}<strong>Choose a bill</strong>Scan or type the bill number from the receipt.</div></div>
    </div>`;

  let timer;
  async function search() {
    const q = $('#q').value.trim();
    const rows = await api(`/pos/bills${q ? `?q=${encodeURIComponent(q)}` : ''}`);
    $('#list').innerHTML = rows.length ? rows.map((b) => html`<li class="clickable" data-bill="${b.billNo}">
      <span class="status-icon ${b.status === 'VOIDED' ? 'bad' : b.refunded > 0 ? 'warn' : 'good'}">${raw(icon('receipt'))}</span>
      <div class="grow"><div class="title mono">${b.billNo}</div><div class="meta">${fmt.dateTime(b.time)} · ${b.items} items · ${b.cashier}</div></div>
      <div style="text-align:right"><strong class="tabular">${fmt.money(b.total)}</strong>${raw(b.status === 'VOIDED' ? '<div><span class="badge bad">Cancelled</span></div>' : b.refunded > 0 ? html`<div class="cell-sub">−${fmt.money(b.refunded)} refunded</div>` : '')}</div></li>`).join('')
      : html`<li><div class="empty" style="width:100%">No bills found.</div></li>`;
    if (rows.length === 1 && q) show(rows[0].billNo);
  }

  async function show(billNo) {
    const b = await api(`/pos/bills/${encodeURIComponent(billNo)}`);
    open = b;
    $$('#list li').forEach((li) => li.classList.toggle('sel', li.dataset.bill === billNo));
    const canAct = b.status === 'COMPLETED' && b.ageDays <= Number(b.shop.return_days);
    $('#detail').innerHTML = html`
      <div class="card-head"><div><h2 class="mono">${b.billNo} ${raw(b.status === 'VOIDED' ? '<span class="badge bad" style="font-family:var(--font)">Cancelled</span>' : '')}</h2>
        <p>${fmt.dateTime(b.completedAt)} · ${b.counter} · ${b.cashier}${b.customerPhone ? ` · ${b.customerName || ''} ${b.customerPhone}` : ''}</p></div>
        <div class="row">
          <a class="btn btn-sm" href="/receipt.html?bill=${encodeURIComponent(b.billNo)}" target="_blank" rel="noopener">${raw(icon('receipt'))}Reprint</a>
          ${raw(canAct && canReturn ? html`<button class="btn btn-sm" id="ret">${raw(icon('refresh'))}Return items</button>` : '')}
          ${raw(canAct ? html`<button class="btn btn-sm btn-danger" id="void">Cancel bill</button>` : '')}
        </div></div>
      ${raw(b.status === 'VOIDED' ? html`<div class="form-error" style="margin:12px 20px 0">${raw(icon('alertCircle'))}<span>Cancelled: ${b.voidReason}. Approved by ${b.voidApprovedBy}.</span></div>` : '')}
      ${raw(!canAct && b.status === 'COMPLETED' ? html`<p class="muted small" style="padding:8px 20px 0">Older than ${b.shop.return_days} days: returns are closed (FR-RET-04).</p>` : '')}
      <div class="card-body flush"><div class="table-wrap"><table class="table">
        <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Discount</th><th class="num">Paid</th><th class="num">Returned</th></tr></thead>
        <tbody>${raw(b.lines.map((l) => html`<tr><td><div class="cell-main">${l.name}</div><div class="cell-sub">${l.unitName}${l.promotion ? ` · ${l.promotion}` : ''}${l.returnable ? '' : ' · non-returnable'}</div></td>
          <td class="num">${fmt.num(l.quantity)}</td><td class="num">${fmt.money2(l.unitPrice)}</td><td class="num">${l.discount ? `−${fmt.money2(l.discount)}` : '—'}</td>
          <td class="num cell-main">${fmt.money2(l.total)}</td><td class="num">${l.returnedQty > 0 ? fmt.num(l.returnedQty) : '—'}</td></tr>`).join(''))}</tbody></table></div></div>
      <div class="card-foot"><span class="muted small">${b.payments.map((p) => `${p.methodName} ${fmt.money2(p.amount)}`).join(' · ')}</span><strong class="tabular" style="font-size:18px">${fmt.money2(b.total)}</strong></div>
      ${raw(b.returns.length ? html`<ul class="list" style="border-top:1px solid var(--border)">${raw(b.returns.map((r) => html`<li><span class="status-icon warn">${raw(icon('refresh'))}</span><div class="grow"><div class="title">${r.reason}</div><div class="meta">${fmt.dateTime(r.time)} · by ${r.processedBy}</div></div><strong class="tabular">−${fmt.money2(r.refunded || 0)}</strong></li>`).join(''))}</ul>` : '')}`;
    if ($('#ret')) $('#ret').addEventListener('click', () => returnItems(b));
    if ($('#void')) $('#void').addEventListener('click', () => voidBill(b));
  }

  async function approval(purpose, f) {
    return api('/pos/approve', { method: 'POST', body: { purpose, username: f.mu.value, password: f.mp.value } });
  }
  const managerFields = html`<div class="form-grid"><div class="field"><label for="mu">Manager username</label><input class="input" id="mu" name="mu" autocomplete="off"></div>
    <div class="field"><label for="mp">Manager password</label><input class="input" id="mp" name="mp" type="password" autocomplete="off"></div></div>`;

  async function returnItems(b) {
    const limit = Number(b.shop.refund_approval_limit);
    const lines = b.lines.filter((l) => l.returnable && l.quantity - l.returnedQty > 0);
    if (!lines.length) { toast('Nothing on this bill can be returned.', 'bad'); return; }
    const r = await modal({
      title: `Return items from ${b.billNo}`, width: 760, submitText: 'Refund',
      subtitle: `Refund is the price actually paid, including any discount (BR-09). Refunds above ${fmt.money(limit)} need a manager.`,
      body: html`<div class="table-wrap" style="border:1px solid var(--border);border-radius:var(--radius)"><table class="table compact">
        <thead><tr><th>Item</th><th class="num">Can return</th><th class="num" style="width:120px">Return</th><th>Condition</th><th class="num">Refund</th></tr></thead>
        <tbody>${raw(lines.map((l) => { const max = Math.round((l.quantity - l.returnedQty) * 1000) / 1000; return html`<tr data-line="${l.id}" data-per="${l.total / l.quantity}" data-max="${max}">
          <td><div class="cell-main">${l.name}</div><div class="cell-sub">${l.unitName} · paid ${fmt.money2(l.total / l.quantity)} each</div></td>
          <td class="num">${fmt.num(max)}</td>
          <td class="num"><input class="input" data-k="qty" type="number" min="0" max="${max}" step="${l.isLoose ? '0.001' : '1'}" placeholder="0" style="height:34px;text-align:right" aria-label="Return quantity ${l.name}"></td>
          <td><select class="select" data-k="cond" style="height:34px" aria-label="Condition ${l.name}"><option value="RESELLABLE">Back to shelf</option><option value="DAMAGED">Damaged (write off)</option></select></td>
          <td class="num cell-main" data-k="refund">—</td></tr>`; }).join(''))}</tbody></table></div>
        <div class="form-grid">
          <div class="field"><label for="rr">Reason</label><input class="input" id="rr" name="reason" placeholder="e.g. Wrong size, damaged" required></div>
          <div class="field"><label for="rm">Refund by</label><select class="select" id="rm" name="method">${raw(b.payments.filter((p) => p.method !== 'POINTS').map((p) => html`<option value="${p.method}">${p.methodName}</option>`).join('') || '<option value="CASH">Cash</option>')}</select></div>
        </div>
        <div class="change" id="rtotal"><span>Refund total</span><span>Rs 0</span></div>
        <div id="ret-approval" hidden><p class="muted small" style="margin-bottom:8px">Over the limit: a manager must approve.</p>${raw(managerFields)}</div>`,
      async onSubmit(f) {
        const picked = $$('tr[data-line]', f).map((tr) => ({ saleLineId: Number(tr.dataset.line), quantity: Number($('[data-k="qty"]', tr).value) || 0, condition: $('[data-k="cond"]', tr).value })).filter((x) => x.quantity > 0);
        if (!picked.length) throw new Error('Type a quantity for at least one item.');
        const total = refundTotal(f);
        let approvalToken = null;
        if (total > limit) approvalToken = (await approval('REFUND', f)).token;
        return api('/pos/returns', { method: 'POST', body: { billNo: b.billNo, lines: picked, refundMethod: f.method.value, reason: f.reason.value, approvalToken } });
      },
    });
    if (r) { toast(`Refunded ${fmt.money2(r.refunded)}. Stock updated.`); search(); show(b.billNo); }
  }
  function refundTotal(scope) {
    let t = 0;
    $$('tr[data-line]', scope).forEach((tr) => {
      const q = Math.min(Number($('[data-k="qty"]', tr).value) || 0, Number(tr.dataset.max));
      const v = Math.round(q * Number(tr.dataset.per) * 100) / 100;
      $('[data-k="refund"]', tr).textContent = q ? fmt.money2(v) : '—';
      t += v;
    });
    return Math.round(t * 100) / 100;
  }
  document.addEventListener('input', (e) => {
    if (!e.target.closest('tr[data-line]')) return;
    const form = e.target.closest('form');
    const t = refundTotal(form);
    $('#rtotal', form).innerHTML = html`<span>Refund total</span><span>${fmt.money2(t)}</span>`;
    $('#ret-approval', form).hidden = !(t > Number(open.shop.refund_approval_limit));
  });

  async function voidBill(b) {
    const r = await modal({
      title: `Cancel bill ${b.billNo}?`, danger: true, submitText: 'Cancel bill and refund',
      subtitle: `Everything still on the bill goes back to stock and ${fmt.money2(b.total)} (minus earlier refunds) is refunded the way it was paid. A manager must approve.`,
      body: html`<div class="field"><label for="vr">Reason</label><input class="input" id="vr" name="reason" placeholder="e.g. Customer changed mind at counter" required></div>${raw(managerFields)}`,
      async onSubmit(f) {
        const a = await approval('VOID', f);
        return api(`/pos/bills/${encodeURIComponent(b.billNo)}/void`, { method: 'POST', body: { reason: f.reason.value, approvalToken: a.token } });
      },
    });
    if (r) { toast(`Bill cancelled. Refunded ${r.refunds.map((x) => `${fmt.money2(x.amount)} ${x.method.toLowerCase()}`).join(' + ') || 'nothing'}.`); search(); show(b.billNo); }
  }

  $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  $('#list').addEventListener('click', (e) => { const li = e.target.closest('[data-bill]'); if (li) show(li.dataset.bill); });
  const pre = new URLSearchParams(location.search).get('bill');
  await search();
  if (pre) show(pre);
  $('#q').focus();
})();
