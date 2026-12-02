/* global GM */
// Smart insights (FR-DSS-01..07). Every number shows how it was worked out, and nothing is
// ordered or discounted until a person approves it.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, barChart } = GM;
  await GM.layout.init({ title: 'Smart insights', crumb: 'Insights' });
  const canOrder = GM.layout.can('purchasing.manage');
  const canMarkdown = GM.layout.can('markdowns.approve');
  const page = $('#page');
  const params = new URLSearchParams(location.search);
  let tab = params.get('tab') || 'reorder';
  const products = await api('/products?status=active');
  const productOptions = (sel) => products.map((p) => html`<option value="${p.id}" ${raw(p.id === sel ? 'selected' : '')}>${p.name}</option>`).join('');

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Smart insights</h1><p>Recommendations worked out from 12 months of sales, stock and delivery records. A person always decides.</p></div>
    </div>
    <div class="card">
      <div class="tabs" id="tabs">${raw([['reorder', 'What to reorder'], ['forecast', 'Demand forecast'], ['suppliers', 'Best supplier'], ['markdowns', 'Expiry discounts']]
        .map(([k, l]) => html`<button class="tab" data-tab="${k}">${l}</button>`).join(''))}</div>
      <div id="body"></div>
    </div>`;

  function setTab(t) {
    tab = t;
    $$('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    history.replaceState(null, '', `?tab=${t}`);
    $('#body').innerHTML = '<div class="card-body"><div class="skeleton" style="height:300px"></div></div>';
    ({ reorder, forecast, suppliers, markdowns })[t]().catch((err) => toast(err.message, 'bad'));
  }

  // ---------- FR-DSS-01/02 ----------
  async function reorder() {
    const d = await api('/smart/reorder');
    const flagged = d.rows.filter((r) => r.flagged);
    $('#body').innerHTML = html`
      <div class="card-body" style="padding-bottom:0">
        <div class="form-error" style="background:var(--info-soft);color:var(--text)">${raw(icon('sparkles'))}<span>
          <strong>Reorder point (ROP)</strong> = average daily demand (last ${d.demandDays} days) × seasonal factor × supplier lead time + safety stock.
          A product is flagged when its usable stock is at or below the ROP. <strong>Suggested order</strong> = target stock − usable stock − already on order, so nothing is ordered twice.
          ${d.events.length ? html` Season now: <strong>${d.events.join(', ')}</strong>.` : ' No seasonal event today, so the factor is 1.'}</span></div>
      </div>
      <div class="toolbar"><strong>${flagged.length} of ${d.rows.length} products need ordering</strong><span class="grow"></span>
        <label class="row small"><input type="checkbox" class="check" id="all"> Show all products</label></div>
      <div class="table-wrap"><table class="table compact">
        <thead><tr><th>Product</th><th class="num">Avg / day</th><th class="num">Season</th><th class="num">Lead time</th><th class="num">Safety</th><th class="num">ROP</th><th class="num">Usable stock</th><th class="num">On order</th><th class="num">Days left</th><th>Suggested order</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div>`;
    const render = (all) => {
      const rows = all ? d.rows : flagged;
      $('#rows').innerHTML = rows.length ? rows.map((r) => html`<tr>
        <td><a class="cell-main" href="/product.html?id=${r.id}">${r.name}</a><div class="cell-sub">${r.supplier ? `cheapest: ${r.supplier}` : 'no supplier'}</div></td>
        <td class="num">${fmt.qty(r.avgDaily, r.unit)}</td><td class="num">×${r.factor.toFixed(2)}</td><td class="num">${r.lead} days</td>
        <td class="num">${fmt.qty(r.safety, r.unit)}</td><td class="num cell-main">${fmt.qty(r.rop, r.unit)}</td>
        <td class="num">${raw(r.flagged ? html`<span class="badge bad">${fmt.qty(r.stock, r.unit)}</span>` : fmt.qty(r.stock, r.unit))}</td>
        <td class="num">${r.onOrder > 0 ? fmt.qty(r.onOrder, r.unit) : '—'}</td>
        <td class="num">${r.daysLeft === null ? '—' : r.daysLeft < 1 ? '<1' : fmt.num(Math.floor(r.daysLeft))}</td>
        <td>${raw(r.flagged ? (r.suggestedUnits ? html`<strong>${r.suggestedUnits} × ${r.unitName}</strong>` : '<span class="muted">already on order</span>') : '<span class="muted">—</span>')}</td>
        <td class="actions">${raw(r.flagged && r.suggestedUnits && canOrder && r.supplierId ? html`<a class="btn btn-sm" href="/purchase-order.html?new=1&supplier=${r.supplierId}">Order</a>` : '')}</td></tr>`).join('')
        : html`<tr><td colspan="11"><div class="empty">${raw(icon('checkCircle'))}<strong>Nothing to reorder</strong>Every product is above its reorder point.</div></td></tr>`;
    };
    render(false);
    $('#all').addEventListener('change', (e) => render(e.target.checked));
  }

  // ---------- FR-DSS-03/04 ----------
  let fProduct = products.find((p) => p.code === 'P001')?.id || products[0].id;
  let fPeriod = null;
  async function forecast() {
    const d = await api(`/smart/forecast/${fProduct}${fPeriod ? `?period=${fPeriod}` : ''}`);
    fPeriod = d.period;
    const unit = d.product.unit;
    const acc = d.accuracy;
    $('#body').innerHTML = html`
      <div class="toolbar">
        <select class="select" id="fp" style="width:260px" aria-label="Product">${raw(productOptions(fProduct))}</select>
        <div class="row"><span class="small muted">Average of the last</span><select class="select" id="fn" style="width:110px" aria-label="Period">${raw([3, 7, 14, 28].map((n) => html`<option value="${n}" ${raw(n === d.period ? 'selected' : '')}>${n} days</option>`).join(''))}</select></div>
      </div>
      <div class="card-body">
        <div class="grid grid-4" style="margin-bottom:16px">
          <div class="card kpi"><span class="kpi-label">Forecast for tomorrow</span><div class="kpi-value">${fmt.qty(d.nextDay, unit)}</div><div class="kpi-sub">${d.method}</div></div>
          <div class="card kpi"><span class="kpi-label">Next 7 days</span><div class="kpi-value">${fmt.qty(d.next7, unit)}</div><div class="kpi-sub">Tomorrow's forecast × 7</div></div>
          <div class="card kpi"><span class="kpi-label">Forecast accuracy</span><div class="kpi-value">${acc.accuracy === null ? '—' : `${acc.accuracy.toFixed(0)}%`}</div>
            <div class="kpi-sub">${acc.mape === null ? 'Not enough sales to test' : `Average error ${acc.mape.toFixed(1)}% on the last ${acc.days} days (${acc.tested} days with sales)`}</div></div>
          <div class="card kpi"><span class="kpi-label">How it works</span><div class="kpi-value" style="font-size:16px">Moving average</div><div class="kpi-sub">Example: sales 30, 35, 40 → forecast 35 (FR-DSS-03)</div></div>
        </div>
        <div id="fchart"></div>
        <p class="muted small" style="margin-top:8px">Bars are what really sold each day; the line is what the ${d.period}-day average predicted for that day. The last ${acc.days} days are the held-out test (FR-DSS-04).</p>
      </div>`;
    barChart($('#fchart'), d.series.map((x) => ({ label: fmt.date(x.day), short: fmt.dayShort(x.day), value: x.actual })),
      { label: 'Sold', barLabel: 'Actual sales', axis: 'number', height: 260, format: (v) => fmt.qty(v, unit),
        line: { label: `${d.period}-day forecast`, values: d.series.map((x) => x.forecast), format: (v) => fmt.qty(v, unit) } });
    $('#fp').addEventListener('change', (e) => { fProduct = Number(e.target.value); forecast(); });
    $('#fn').addEventListener('change', (e) => { fPeriod = Number(e.target.value); forecast(); });
  }

  // ---------- FR-DSS-05/06 ----------
  let sProduct = products.find((p) => p.code === 'P020')?.id || products[0].id;
  async function suppliers() {
    const d = await api(`/smart/suppliers/${sProduct}`);
    const w = d.weights;
    const bar = (v) => html`<div class="row" style="justify-content:flex-end;gap:8px"><div class="bar" style="width:70px"><span style="width:${Math.min(100, v).toFixed(0)}%"></span></div><span class="tabular" style="width:38px;text-align:right">${v.toFixed(0)}</span></div>`;
    $('#body').innerHTML = html`
      <div class="toolbar"><select class="select" id="sp" style="width:260px" aria-label="Product">${raw(productOptions(sProduct))}</select>
        <span class="muted small grow">Needed: ${fmt.qty(d.needBase, d.product.unit)} (target − stock)</span></div>
      <div class="card-body" style="padding-bottom:0"><div class="form-error" style="background:var(--info-soft);color:var(--text)">${raw(icon('sparkles'))}<span>
        <strong>Score</strong> = price × ${w.price} + delivery × ${w.delivery} + reliability × ${w.reliability}.
        Price = lowest cost ÷ this cost × 100 · Delivery = fastest lead time ÷ this lead time × 100 · Reliability = on-time deliveries %.
        Only suppliers that can deliver the quantity are ranked. Weights are in Settings.</span></div></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>#</th><th>Supplier</th><th class="num">Cost per unit</th><th class="num">Lead time</th><th class="num">On time</th><th class="num">Price</th><th class="num">Delivery</th><th class="num">Reliability</th><th class="num">Score</th></tr></thead>
        <tbody>${raw(d.rows.map((r, i) => html`<tr>
          <td>${raw(r.score === null ? '—' : i === 0 ? '<span class="badge good">Best</span>' : `#${i + 1}`)}</td>
          <td><a class="cell-main" href="/supplier.html?id=${r.id}">${r.name}</a><div class="cell-sub">${r.unitName} at ${fmt.money2(r.unitCost)} · ${r.deliveries} deliveries${r.reason ? ` · not ranked: ${r.reason}` : ''}</div></td>
          <td class="num">${fmt.money2(r.costPerBase * (d.product.unit === 'pc' ? 1 : 1000))} / ${d.product.unit === 'g' ? 'kg' : d.product.unit === 'ml' ? 'L' : 'pc'}</td>
          <td class="num">${r.leadDays} days<div class="cell-sub">actual ${r.actualLead ?? '—'}</div></td>
          <td class="num">${r.deliveries ? `${Number(r.onTimePct).toFixed(0)}%` : 'no history'}</td>
          <td class="num">${raw(r.score === null ? '—' : bar(r.priceScore))}</td><td class="num">${raw(r.score === null ? '—' : bar(r.deliveryScore))}</td>
          <td class="num">${raw(r.score === null ? '—' : bar(r.reliability))}</td>
          <td class="num"><strong style="font-size:16px">${r.score === null ? '—' : r.score.toFixed(1)}</strong></td></tr>`).join(''))}</tbody></table></div>`;
    $('#sp').addEventListener('change', (e) => { sProduct = Number(e.target.value); suppliers(); });
  }

  // ---------- FR-DSS-07 / FR-PRC-05 ----------
  async function markdowns() {
    const d = await api('/smart/markdowns');
    const STATE = { PENDING: ['warn', 'Waiting for approval'], APPROVED: ['good', 'Approved'], REJECTED: ['', 'Rejected'], EXPIRED: ['', 'Expired'] };
    const per = (unit) => (unit === 'g' ? ['kg', 1000] : unit === 'ml' ? ['L', 1000] : ['pc', 1]);
    $('#body').innerHTML = html`
      <div class="toolbar"><span class="small grow">Rules: ${d.rules.map((x) => `${x.fromDays}–${x.toDays} days left → ${fmt.num(x.pct)}% off`).join(' · ')}. Never below cost. Discounts apply at the counter only after approval.</span>
        ${raw(canMarkdown ? html`<button class="btn btn-primary btn-sm" id="gen">${raw(icon('sparkles'))}Suggest discounts</button>` : '')}</div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Product</th><th>Expiry</th><th class="num">Stock</th><th class="num">Price → discounted</th><th class="num">Cost</th><th>Status</th><th class="actions"></th></tr></thead>
        <tbody>${raw(d.rows.length ? d.rows.map((m) => { const [u, f] = per(m.unit); const pctNow = m.approvedPct || m.recommendedPct || m.suggestedPct;
          return html`<tr>
          <td><a class="cell-main" href="/product.html?id=${m.productId}">${m.name}</a><div class="cell-sub mono">B-${m.batchId}</div></td>
          <td>${fmt.date(m.expiry)} <span class="badge ${m.daysLeft <= 3 ? 'bad' : 'warn'}">${m.daysLeft === 0 ? 'Today' : `${m.daysLeft} days`}</span></td>
          <td class="num">${fmt.qty(m.qty, m.unit)}</td>
          <td class="num">${fmt.money2(m.pricePerBase * f)} → <strong>${fmt.money2(m.pricePerBase * f * (1 - pctNow / 100))}</strong> / ${u}<div class="cell-sub">${fmt.num(pctNow)}% off${m.maxPct < (m.rulePct || 0) ? ' (capped at cost)' : ''}</div></td>
          <td class="num">${fmt.money2(m.cost * f)} / ${u}</td>
          <td>${raw(m.status ? html`<span class="badge ${STATE[m.status][0]}">${STATE[m.status][1]}</span>${raw(m.approvedBy ? html`<div class="cell-sub">${m.approvedBy}</div>` : '')}` : '<span class="muted small">not suggested yet</span>')}</td>
          <td class="actions">${raw(canMarkdown && m.status === 'PENDING' ? html`<button class="btn btn-sm btn-primary" data-ok="${m.markdownId}" data-pct="${m.recommendedPct}" data-max="${m.maxPct}" data-name="${m.name}">Approve</button>
            <button class="btn btn-sm btn-ghost" data-no="${m.markdownId}">Reject</button>` : canMarkdown && m.status === 'APPROVED' ? html`<button class="btn btn-sm btn-ghost" data-no="${m.markdownId}">Stop</button>` : '')}</td></tr>`; }).join('')
          : html`<tr><td colspan="7"><div class="empty">${raw(icon('checkCircle'))}<strong>Nothing close to expiry</strong></div></td></tr>`)}</tbody></table></div>
      ${raw(d.history.length ? html`<div class="card-head" style="padding-bottom:8px"><div><h2>Recent decisions</h2></div></div><ul class="list">${raw(d.history.slice(0, 8).map((h) => html`<li>
        <div class="grow"><div class="title">${h.name}: ${fmt.num(h.approvedPct || h.recommendedPct)}% off</div><div class="meta">${fmt.dateTime(h.recommendedAt)}${h.decidedBy ? ` · ${h.decidedBy}` : ''}</div></div>
        <span class="muted small">${fmt.money(h.discountGiven)} discount given</span><span class="badge ${STATE[h.status][0]}">${STATE[h.status][1]}</span></li>`).join(''))}</ul>` : '')}`;
    if ($('#gen')) $('#gen').addEventListener('click', async () => { const r = await api('/smart/markdowns/generate', { method: 'POST' }); toast(r.created ? `${r.created} discount${r.created === 1 ? '' : 's'} suggested. Approve them below.` : 'No new suggestions.'); markdowns(); });
    $$('[data-ok]').forEach((b) => b.addEventListener('click', async () => {
      const ok = await modal({ title: `Approve discount: ${b.dataset.name}`, submitText: 'Approve',
        subtitle: `Suggested ${b.dataset.pct}%. The most allowed is ${b.dataset.max}% (the price cannot go below cost).`,
        body: html`<div class="field"><label for="mp">Discount</label><div class="input-group"><input class="input" id="mp" name="pct" type="number" min="1" max="${b.dataset.max}" step="0.5" value="${b.dataset.pct}"><span class="addon">%</span></div></div>`,
        onSubmit: (f) => api(`/smart/markdowns/${b.dataset.ok}/approve`, { method: 'POST', body: { pct: Number(f.pct.value) } }) });
      if (ok) { toast('Approved. The counter applies it to this batch now.'); markdowns(); }
    }));
    $$('[data-no]').forEach((b) => b.addEventListener('click', async () => { await api(`/smart/markdowns/${b.dataset.no}/reject`, { method: 'POST' }); toast('Discount stopped.'); markdowns(); }));
  }

  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
  setTab(tab);
})();
