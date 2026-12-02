/* global GM */
// Alerts (FR-ALR-01..04, FR-DSS-08). Live alerts come straight from the database views and
// clear themselves when fixed; recorded alerts (cash, counts, suspicious activity) need a review.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, toast } = GM;
  await GM.layout.init({ title: 'Alerts', crumb: 'Overview' });
  const page = $('#page');
  let tab = new URLSearchParams(location.search).get('tab') || 'review';
  let live = null;
  const TYPE = { CASH_SHORT: ['warn', 'Cash difference', 'cash'], COUNT_DIFF: ['warn', 'Count difference', 'layers'], SUSPICIOUS: ['bad', 'Please review', 'shield'] };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Alerts</h1><p>Stock, expiry and payment alerts update themselves. Cash, count and suspicious-activity flags stay until a manager reviews them. A flag means "please look", not proof of fraud.</p></div>
    </div>
    <div class="grid grid-4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="tabs" id="tabs"></div>
      <div id="body"></div>
    </div>`;

  async function loadLive() {
    live = await api('/alerts/live');
    const c = live.counts;
    const card = (label, v, ic, sub, tone) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="status-icon ${tone}">${raw(icon(ic))}</span></div><div class="kpi-value">${v}</div><div class="kpi-sub">${sub}</div></div>`;
    $('#kpis').innerHTML = [
      card('To review', fmt.int(c.toReview), 'shield', 'Cash, counts and suspicious activity', c.toReview ? 'bad' : 'good'),
      card('Out or low on stock', `${fmt.int(c.outOfStock)} / ${fmt.int(c.lowStock)}`, 'box', 'Out of stock / below reorder level', c.outOfStock ? 'bad' : c.lowStock ? 'warn' : 'good'),
      card('Expiry', `${fmt.int(c.expired)} / ${fmt.int(c.nearExpiry)}`, 'clock', 'Expired batches / expiring within 7 days', c.expired ? 'bad' : c.nearExpiry ? 'warn' : 'good'),
      card('Supplier payments', `${fmt.int(c.overdue)} / ${fmt.int(c.dueSoon)}`, 'truck', 'Overdue / due within 3 days', c.overdue ? 'bad' : c.dueSoon ? 'warn' : 'good'),
    ].join('');
    $('#tabs').innerHTML = [['review', 'To review', c.toReview], ['stock', 'Stock', Number(c.outOfStock) + Number(c.lowStock)], ['expiry', 'Expiry', Number(c.expired) + Number(c.nearExpiry)],
      ['payments', 'Supplier payments', Number(c.overdue) + Number(c.dueSoon)], ['history', 'Reviewed', null]]
      .map(([k, l, n]) => html`<button class="tab" data-tab="${k}" aria-selected="${String(k === tab)}">${l}${raw(n !== null ? html`<span class="count">${n}</span>` : '')}</button>`).join('');
  }

  function setTab(t) {
    tab = t;
    $$('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    history.replaceState(null, '', t === 'review' ? location.pathname : `?tab=${t}`);
    if (t === 'review' || t === 'history') recorded(t === 'review' ? 'OPEN' : 'REVIEWED');
    if (t === 'stock') stock();
    if (t === 'expiry') expiry();
    if (t === 'payments') payments();
  }

  async function recorded(status) {
    const d = await api(`/alerts?status=${status}`);
    const open = status === 'OPEN';
    $('#body').innerHTML = html`
      ${raw(open && d.people.length ? html`<div class="toolbar" style="background:var(--warn-soft)"><span class="small"><strong>Repeated flags, last 30 days:</strong> ${d.people.map((p) => `${p.user} (${p.flags})`).join(' · ')}</span></div>` : '')}
      ${raw(open && d.rows.length ? html`<div class="toolbar"><label class="row small"><input type="checkbox" class="check" id="all"> Select all</label><span class="grow"></span>
        <button class="btn btn-sm" id="dismiss">Dismiss</button><button class="btn btn-sm btn-primary" id="reviewed">${raw(icon('check'))}Mark reviewed</button></div>` : '')}
      ${raw(d.rows.length ? html`<ul class="list">${raw(d.rows.map((a) => {
        const [tone, label, ic] = TYPE[a.type] || ['info', a.type, 'alert'];
        return html`<li>${raw(open ? html`<input type="checkbox" class="check" data-id="${a.id}" aria-label="Select alert">` : '')}
          <span class="status-icon ${tone}">${raw(icon(ic))}</span>
          <div class="grow"><div class="title">${a.message}</div>
            <div class="meta">${[a.user && `${a.user} (${a.role})`, a.counter, a.product, fmt.dateTime(a.time)].filter(Boolean).join(' · ')}${a.reviewedBy ? ` · reviewed by ${a.reviewedBy}` : ''}</div></div>
          <span class="badge ${tone}">${label}</span></li>`;
      }).join(''))}</ul>` : html`<div class="empty">${raw(icon('checkCircle'))}<strong>${open ? 'Nothing to review' : 'No reviewed alerts yet'}</strong>${open ? 'All flags have been checked.' : ''}</div>`)}`;
    if (!open || !d.rows.length) return;
    $('#all').addEventListener('change', (e) => $$('[data-id]').forEach((c) => { c.checked = e.target.checked; }));
    const act = async (s) => {
      const ids = $$('[data-id]').filter((c) => c.checked).map((c) => Number(c.dataset.id));
      if (!ids.length) { toast('Tick at least one alert.', 'bad'); return; }
      const r = await api('/alerts/review', { method: 'POST', body: { ids, status: s } });
      toast(`${r.updated} alert${r.updated === 1 ? '' : 's'} ${s === 'DISMISSED' ? 'dismissed' : 'marked reviewed'}.`);
      await loadLive(); setTab('review');
      const b = $('[data-badge="alerts"]'); if (b) { const c = await api('/alerts/count'); b.textContent = c.total; b.hidden = !c.total; }
    };
    $('#reviewed').addEventListener('click', () => act('REVIEWED'));
    $('#dismiss').addEventListener('click', () => act('DISMISSED'));
  }

  function stock() {
    $('#body').innerHTML = live.stock.length ? html`<ul class="list">${raw(live.stock.map((s) => html`<li>
      <span class="status-icon ${s.status === 'OUT' ? 'bad' : 'warn'}">${raw(icon('box'))}</span>
      <div class="grow"><div class="title"><a href="/product.html?id=${s.productId}">${s.name}</a></div>
        <div class="meta">${fmt.qty(s.qty, s.unit)} left · reorder at ${fmt.qty(s.reorder, s.unit)}${s.onOrder > 0 ? ` · ${fmt.qty(s.onOrder, s.unit)} already ordered` : ''}</div></div>
      <span class="badge ${s.status === 'OUT' ? 'bad' : 'warn'}">${s.status === 'OUT' ? 'Out of stock' : 'Low stock'}</span>
      ${raw(GM.layout.can('purchasing.manage') && !(s.onOrder > 0) ? '<a class="btn btn-sm" href="/purchase-order.html?new=1">Order</a>' : '')}</li>`).join(''))}</ul>`
      : html`<div class="empty">${raw(icon('checkCircle'))}<strong>Stock is fine</strong>Every product is above its reorder level.</div>`;
  }

  function expiry() {
    const rows = [...live.expired.map((e) => ({ ...e, expiredRow: true })), ...live.near];
    $('#body').innerHTML = rows.length ? html`<ul class="list">${raw(rows.map((b) => html`<li>
      <span class="status-icon ${b.expiredRow || b.daysLeft <= 3 ? 'bad' : 'warn'}">${raw(icon('clock'))}</span>
      <div class="grow"><div class="title"><a href="/product.html?id=${b.productId}">${b.name}</a> <span class="mono muted">B-${b.batchId}</span></div>
        <div class="meta">${fmt.qty(b.qty, b.unit)} · ${fmt.money(b.value)} at cost · expires ${fmt.date(b.expiry)}${b.markdown ? ` · markdown ${b.markdown.toLowerCase()}` : ''}</div></div>
      <span class="badge ${b.expiredRow || b.daysLeft <= 3 ? 'bad' : 'warn'}">${b.expiredRow ? `Expired ${b.daysExpired} days ago` : b.daysLeft === 0 ? 'Expires today' : `${b.daysLeft} days left`}</span>
      ${raw(b.expiredRow && GM.layout.can('inventory.writeoff') ? '<a class="btn btn-sm" href="/stock.html?tab=expired">Write off</a>' : '')}</li>`).join(''))}</ul>`
      : html`<div class="empty">${raw(icon('checkCircle'))}<strong>No expiry problems</strong></div>`;
  }

  function payments() {
    $('#body').innerHTML = live.dues.length ? html`<ul class="list">${raw(live.dues.map((d) => html`<li>
      <span class="status-icon ${d.daysLeft < 0 ? 'bad' : 'warn'}">${raw(icon('truck'))}</span>
      <div class="grow"><div class="title"><a href="/supplier.html?id=${d.supplierId}">${d.supplier}</a></div>
        <div class="meta">${d.grns} deliver${d.grns === 1 ? 'y' : 'ies'} unpaid · oldest due ${fmt.date(d.dueDate)}</div></div>
      <strong class="tabular">${fmt.money(d.amount)}</strong>
      <span class="badge ${d.daysLeft < 0 ? 'bad' : 'warn'}">${d.daysLeft < 0 ? `${-d.daysLeft} days overdue` : d.daysLeft === 0 ? 'Due today' : `Due in ${d.daysLeft} days`}</span>
      ${raw(GM.layout.can('supplier_payments.manage') ? '<a class="btn btn-sm" href="/finance.html?tab=dues">Pay</a>' : '')}</li>`).join(''))}</ul>`
      : html`<div class="empty">${raw(icon('checkCircle'))}<strong>No payments due</strong>Nothing is overdue or due in the next 3 days.</div>`;
  }

  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
  try { await loadLive(); setTab(tab); } catch (err) { toast(err.message, 'bad'); }
})();
