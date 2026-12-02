/* global GM */
// Finance (FR-FIN-01..06): cash book, supplier payments, operating expenses, payments due.
// Money is never edited or deleted: a mistake is fixed with a reversing entry (BR-12).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, delta, barChart } = GM;
  await GM.layout.init({ title: 'Cash book & expenses', crumb: 'Finance' });
  const canPay = GM.layout.can('supplier_payments.manage');
  const canExpense = GM.layout.can('expenses.manage');
  const page = $('#page');
  const params = new URLSearchParams(location.search);
  let tab = params.get('tab') || 'cashbook';
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const range = { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(now) };
  const METHOD = { CASH: 'Cash', CARD: 'Card', JAZZCASH: 'JazzCash', EASYPAISA: 'Easypaisa', BANK_TRANSFER: 'Bank transfer' };
  const SOURCE = { SALE: 'Sales', REFUND: 'Customer refunds', SUPPLIER_PAYMENT: 'Supplier payments', EXPENSE: 'Expenses' };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Cash book & expenses</h1><p>Every rupee in or out, recorded once with its date, method and reason. Money records are never edited; mistakes are reversed.</p></div>
      <div class="page-actions">
        ${raw(canExpense ? html`<button class="btn" id="add-exp">${raw(icon('plus'))}Add expense</button>` : '')}
        ${raw(canPay ? html`<button class="btn btn-primary" id="pay">${raw(icon('cash'))}Pay supplier</button>` : '')}
      </div>
    </div>
    <div class="grid grid-4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="tabs" id="tabs">
        <button class="tab" data-tab="cashbook">Cash book</button>
        <button class="tab" data-tab="payments">Supplier payments</button>
        <button class="tab" data-tab="dues">Payments due</button>
        <button class="tab" data-tab="expenses">Expenses</button>
      </div>
      <div id="body"></div>
    </div>`;

  async function kpis() {
    const s = await api('/finance/summary');
    const net = s.month.moneyIn - s.month.moneyOut;
    const card = (label, v, ic, sub) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(ic))}</span></div><div class="kpi-value">${v}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
    $('#kpis').innerHTML = [
      card('Money in this month', fmt.compactMoney(s.month.moneyIn), 'arrowDown', `${delta(s.month.moneyIn, s.sameDaysLastMonth.moneyIn)} vs same days last month`),
      card('Money out this month', fmt.compactMoney(s.month.moneyOut), 'arrowUp', html`incl. ${fmt.compactMoney(s.expensesThisMonth)} expenses`),
      card('Net cash flow', `${net < 0 ? '−' : ''}${fmt.compactMoney(Math.abs(net))}`, 'trend', html`cash in drawer and bank since the 1st`),
      card('Owed to suppliers', fmt.compactMoney(s.suppliers.owed), 'truck', s.suppliers.overdue > 0 ? html`<span class="badge bad">${fmt.money(s.suppliers.overdue)} overdue</span>` : 'Nothing overdue'),
    ].join('');
  }

  function setTab(t) {
    tab = t;
    $$('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    history.replaceState(null, '', t === 'cashbook' ? location.pathname : `?tab=${t}`);
    ({ cashbook, payments, dues, expenses })[t]().catch((err) => toast(err.message, 'bad'));
  }

  // ---------- cash book ----------
  async function cashbook() {
    const presets = {
      today: [ymd(now), ymd(now)],
      week: [ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), ymd(now)],
      month: [ymd(new Date(now.getFullYear(), now.getMonth(), 1)), ymd(now)],
      last: [ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)), ymd(new Date(now.getFullYear(), now.getMonth(), 0))],
    };
    $('#body').innerHTML = html`<div class="toolbar">
        <div class="segmented" id="presets">${raw([['today', 'Today'], ['week', '7 days'], ['month', 'This month'], ['last', 'Last month']].map(([k, l]) => html`<button data-p="${k}">${l}</button>`).join(''))}</div>
        <div class="row"><input class="input" type="date" id="from" value="${range.from}" aria-label="From" style="width:160px"><span class="muted">to</span><input class="input" type="date" id="to" value="${range.to}" aria-label="To" style="width:160px"></div>
        <span class="grow"></span><button class="btn btn-sm" id="print">${raw(icon('receipt'))}Print</button></div>
      <div id="cb"><div class="card-body"><div class="skeleton" style="height:240px"></div></div></div>`;
    const mark = () => $$('#presets button').forEach((b) => b.setAttribute('aria-pressed', String(presets[b.dataset.p][0] === range.from && presets[b.dataset.p][1] === range.to)));
    const load = async () => {
      mark();
      const d = await api(`/finance/cashbook?from=${range.from}&to=${range.to}`);
      const t = d.rows.reduce((a, r) => ({ cashIn: a.cashIn + r.cashIn, cashOut: a.cashOut + r.cashOut, onlineIn: a.onlineIn + r.onlineIn, onlineOut: a.onlineOut + r.onlineOut }), { cashIn: 0, cashOut: 0, onlineIn: 0, onlineOut: 0 });
      const src = (dir) => d.bySource.filter((x) => x.direction === dir).reduce((m, x) => { m[x.source] = (m[x.source] || 0) + x.amount; return m; }, {});
      const inS = src('IN');
      const outS = src('OUT');
      $('#cb').innerHTML = html`
        <div class="grid grid-3" style="padding:16px 20px 4px">
          <div><div class="label">Opening balance</div><div class="cell-sub">Cash ${fmt.money2(d.opening.cash)} · Online ${fmt.money2(d.opening.online)}</div></div>
          <div><div class="label">In ${fmt.money(t.cashIn + t.onlineIn)} · Out ${fmt.money(t.cashOut + t.onlineOut)}</div>
            <div class="cell-sub">${Object.entries(inS).map(([k, v]) => `${SOURCE[k]} ${fmt.compactMoney(v)}`).join(' · ')} | ${Object.entries(outS).map(([k, v]) => `${SOURCE[k]} ${fmt.compactMoney(v)}`).join(' · ') || 'no payments out'}</div></div>
          <div><div class="label">Closing balance ${fmt.money(d.closing.cash + d.closing.online)}</div><div class="cell-sub">Cash ${fmt.money2(d.closing.cash)} · Online ${fmt.money2(d.closing.online)}. Cash banked from the drawer is not tracked, so "online" can go below zero.</div></div>
        </div>
        <div class="table-wrap"><table class="table compact">
          <thead><tr><th>Day</th><th class="num">Opening cash</th><th class="num">Cash in</th><th class="num">Cash out</th><th class="num">Closing cash</th><th class="num">Online in</th><th class="num">Online out</th><th class="num">Closing online</th><th class="num">Total</th></tr></thead>
          <tbody>${raw(d.rows.length ? d.rows.map((r) => html`<tr class="clickable" data-day="${r.day}" title="Show entries">
            <td class="cell-main">${new Date(`${r.day}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</td>
            <td class="num muted">${fmt.money(r.openingCash)}</td><td class="num" style="color:var(--good)">${r.cashIn ? `+${fmt.money(r.cashIn)}` : '—'}</td>
            <td class="num" style="color:var(--bad)">${r.cashOut ? `−${fmt.money(r.cashOut)}` : '—'}</td><td class="num cell-main">${fmt.money(r.closingCash)}</td>
            <td class="num" style="color:var(--good)">${r.onlineIn ? `+${fmt.money(r.onlineIn)}` : '—'}</td><td class="num" style="color:var(--bad)">${r.onlineOut ? `−${fmt.money(r.onlineOut)}` : '—'}</td>
            <td class="num">${fmt.money(r.closingOnline)}</td><td class="num cell-main">${fmt.money(r.closingCash + r.closingOnline)}</td></tr>`).join('') : '<tr><td colspan="9"><div class="empty">No money moved in this period.</div></td></tr>')}</tbody>
          ${raw(d.rows.length ? html`<tfoot><tr style="font-weight:700"><td>Total</td><td></td><td class="num">+${fmt.money(t.cashIn)}</td><td class="num">−${fmt.money(t.cashOut)}</td><td class="num">${fmt.money(d.closing.cash)}</td><td class="num">+${fmt.money(t.onlineIn)}</td><td class="num">−${fmt.money(t.onlineOut)}</td><td class="num">${fmt.money(d.closing.online)}</td><td class="num">${fmt.money(d.closing.cash + d.closing.online)}</td></tr></tfoot>` : '')}
        </table></div>`;
      $$('#cb [data-day]').forEach((tr) => tr.addEventListener('click', () => dayEntries(tr.dataset.day)));
    };
    $('#presets').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) { [range.from, range.to] = presets[b.dataset.p]; $('#from').value = range.from; $('#to').value = range.to; load(); } });
    $('#from').addEventListener('change', (e) => { range.from = e.target.value; load(); });
    $('#to').addEventListener('change', (e) => { range.to = e.target.value; load(); });
    $('#print').addEventListener('click', () => print());
    await load();
  }

  async function dayEntries(day) {
    const rows = await api(`/finance/entries?day=${day}`);
    await modal({
      title: `Money on ${fmt.date(day)}`, width: 720, submitText: 'Close', cancelText: 'Back',
      body: html`<div class="table-wrap"><table class="table compact"><thead><tr><th>Time</th><th>What</th><th>Method</th><th class="num">Amount</th></tr></thead>
        <tbody>${raw(rows.map((r) => html`<tr><td>${r.time ? new Date(String(r.time).replace(' ', 'T')).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}</td>
          <td>${r.description}</td><td>${METHOD[r.method] || r.method}</td>
          <td class="num cell-main" style="color:${r.direction === 'IN' ? 'var(--good)' : 'var(--bad)'}">${r.direction === 'IN' ? '+' : '−'}${fmt.money2(Math.abs(r.amount))}${r.amount < 0 ? ' (reversal)' : ''}</td></tr>`).join(''))}</tbody></table></div>`,
    });
  }

  // ---------- supplier payments ----------
  async function payments() {
    const rows = await api('/finance/supplier-payments');
    $('#body').innerHTML = html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Date</th><th>Supplier</th><th>Method</th><th>Reference</th><th>Paid by</th><th class="num">Amount</th><th></th></tr></thead>
      <tbody>${raw(rows.length ? rows.map((p) => html`<tr>
        <td>${fmt.dateTime(p.paidAt)}</td><td><a href="/supplier.html?id=${p.supplierId}" class="cell-main">${p.supplier}</a></td>
        <td>${METHOD[p.method] || p.method}</td><td class="mono small">${p.reference || '—'}</td><td>${p.paidBy}</td>
        <td class="num cell-main" style="color:${p.amount < 0 ? 'var(--bad)' : 'inherit'}">${p.amount < 0 ? '−' : ''}${fmt.money2(Math.abs(p.amount))}</td>
        <td class="actions">${raw(p.amount < 0 ? `<span class="badge warn">Reversal of #${p.reverses}</span>` : p.reversedBy ? '<span class="badge">Reversed</span>'
          : canPay ? html`<button class="btn btn-ghost btn-sm" data-rev="${p.id}">Reverse</button>` : '')}</td></tr>`).join('') : '<tr><td colspan="7"><div class="empty">No payments yet.</div></td></tr>')}</tbody></table></div>`;
    $$('[data-rev]').forEach((b) => b.addEventListener('click', () => reverse('supplier-payments', rows.find((p) => p.id === Number(b.dataset.rev)))));
  }

  // ---------- payments due (FR-ALR-03) ----------
  async function dues() {
    const rows = await api('/finance/dues');
    $('#body').innerHTML = html`<div class="toolbar"><span class="muted small grow">Deliveries not fully paid, oldest first. Due date = delivery date + the supplier's payment terms.</span></div>
      <div class="table-wrap"><table class="table">
      <thead><tr><th>Supplier</th><th>Delivery</th><th>Due</th><th class="num">Delivery value</th><th class="num">Still unpaid</th><th></th></tr></thead>
      <tbody>${raw(rows.length ? rows.map((d) => html`<tr>
        <td class="cell-main"><a href="/supplier.html?id=${d.supplierId}">${d.supplier}</a></td><td class="mono">GRN-${d.grnId} · ${fmt.date(d.receivedAt)}</td>
        <td>${fmt.date(d.dueDate)} <span class="badge ${d.daysLeft < 0 ? 'bad' : d.daysLeft <= 3 ? 'warn' : ''}">${d.daysLeft < 0 ? `${-d.daysLeft} days overdue` : d.daysLeft === 0 ? 'Today' : `in ${d.daysLeft} days`}</span></td>
        <td class="num">${fmt.money(d.amount)}</td><td class="num cell-main">${fmt.money2(d.unpaid)}</td>
        <td class="actions">${raw(canPay ? html`<button class="btn btn-sm" data-pay="${d.supplierId}" data-amt="${d.unpaid}">Pay</button>` : '')}</td></tr>`).join('') : '<tr><td colspan="6"><div class="empty">Everything is paid.</div></td></tr>')}</tbody></table></div>`;
    $$('[data-pay]').forEach((b) => b.addEventListener('click', () => paySupplier(Number(b.dataset.pay), Number(b.dataset.amt))));
  }

  // ---------- expenses (FR-FIN-04) ----------
  const ef = { month: '', categoryId: '' };
  async function expenses() {
    const [d, cats] = await Promise.all([api(`/finance/expenses?${new URLSearchParams(Object.entries(ef).filter(([, v]) => v))}`), api('/finance/expense-categories')]);
    const months = [...new Set(d.byMonth.map((x) => x.month))];
    $('#body').innerHTML = html`
      <div class="card-body" style="padding-bottom:0"><div id="exp-chart"></div></div>
      <div class="toolbar">
        <select class="select" id="em" style="width:180px" aria-label="Month"><option value="">All months</option>${raw(months.slice().reverse().map((m) => html`<option value="${m}" ${raw(m === ef.month ? 'selected' : '')}>${new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</option>`).join(''))}</select>
        <select class="select" id="ec" style="width:180px" aria-label="Category"><option value="">All categories</option>${raw(cats.map((c) => html`<option value="${c.id}" ${raw(String(c.id) === ef.categoryId ? 'selected' : '')}>${c.name}</option>`).join(''))}</select>
        <span class="grow"></span><strong class="small">${fmt.money(d.rows.reduce((a, e) => a + e.amount, 0))} shown</strong></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Method</th><th>Recorded by</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody>${raw(d.rows.length ? d.rows.map((e) => html`<tr><td>${fmt.date(e.date)}</td><td><span class="badge">${e.category}</span></td><td>${e.description || '—'}</td>
          <td>${METHOD[e.method] || e.method}</td><td>${e.recordedBy}</td>
          <td class="num cell-main" style="color:${e.amount < 0 ? 'var(--bad)' : 'inherit'}">${e.amount < 0 ? '−' : ''}${fmt.money2(Math.abs(e.amount))}</td>
          <td class="actions">${raw(e.amount < 0 ? `<span class="badge warn">Reversal of #${e.reverses}</span>` : e.reversedBy ? '<span class="badge">Reversed</span>'
            : canExpense ? html`<button class="btn btn-ghost btn-sm" data-rev="${e.id}">Reverse</button>` : '')}</td></tr>`).join('') : '<tr><td colspan="7"><div class="empty">No expenses.</div></td></tr>')}</tbody></table></div>`;
    const totals = months.map((m) => ({ label: new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
      short: new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short' }), value: d.byMonth.filter((x) => x.month === m).reduce((a, x) => a + x.amount, 0) }));
    if (totals.length) barChart($('#exp-chart'), totals, { height: 170, label: 'Expenses' });
    $('#em').addEventListener('change', (e) => { ef.month = e.target.value; expenses(); });
    $('#ec').addEventListener('change', (e) => { ef.categoryId = e.target.value; expenses(); });
    $$('[data-rev]').forEach((b) => b.addEventListener('click', () => reverse('expenses', d.rows.find((x) => x.id === Number(b.dataset.rev)))));
  }

  async function addExpense() {
    const cats = await api('/finance/expense-categories');
    const ok = await modal({
      title: 'Add an expense', submitText: 'Record expense',
      body: html`<div class="form-grid">
        <div class="field"><label for="x-c">Category</label><select class="select" id="x-c" name="cat">${raw(cats.map((c) => html`<option value="${c.id}">${c.name}</option>`).join(''))}</select></div>
        <div class="field"><label for="x-d">Date</label><input class="input" id="x-d" name="date" type="date" value="${ymd(now)}" max="${ymd(now)}" required></div>
        <div class="field"><label for="x-a">Amount</label><div class="input-group"><input class="input" id="x-a" name="amount" type="number" min="1" step="0.01" required><span class="addon">Rs</span></div></div>
        <div class="field"><label for="x-m">Paid by</label><select class="select" id="x-m" name="method"><option value="CASH">Cash</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CARD">Card</option></select></div>
        <div class="field full"><label for="x-t">Description</label><input class="input" id="x-t" name="desc" placeholder="e.g. Generator diesel"></div></div>`,
      onSubmit: (f) => api('/finance/expenses', { method: 'POST', body: { categoryId: Number(f.cat.value), date: f.date.value, amount: Number(f.amount.value), method: f.method.value, description: f.desc.value } }),
    });
    if (ok) { toast('Expense recorded.'); kpis(); setTab('expenses'); }
  }

  async function reverse(kind, row) {
    const ok = await modal({
      title: 'Reverse this entry?', danger: true, submitText: 'Record reversal',
      subtitle: `A new entry of −${fmt.money2(row.amount)} is added. The original stays in the books (BR-12).`,
      body: '<div class="field"><label for="rv">Reason</label><input class="input" id="rv" name="reason" placeholder="e.g. Entered twice" required></div>',
      onSubmit: (f) => api(`/finance/${kind}/${row.id}/reverse`, { method: 'POST', body: { reason: f.reason.value } }),
    });
    if (ok) { toast('Reversal recorded.'); kpis(); setTab(tab); }
  }

  async function paySupplier(preselect, amount) {
    const list = await api('/suppliers');
    if (await GM.recordSupplierPayment(list, preselect, amount)) { kpis(); setTab(tab === 'cashbook' ? 'payments' : tab); }
  }

  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
  if ($('#pay')) $('#pay').addEventListener('click', () => paySupplier(null));
  if ($('#add-exp')) $('#add-exp').addEventListener('click', addExpense);
  kpis().catch(() => {});
  setTab(tab);
})();
