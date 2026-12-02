/* global GM */
// Stock (FR-INV-01..06, FR-ALR-01/02): levels per product, batches expiring soon or expired,
// write-offs, and the full stock-movement log.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast } = GM;
  await GM.layout.init({ title: 'Stock', crumb: 'Inventory' });
  const canWriteOff = GM.layout.can('inventory.writeoff');
  const page = $('#page');
  const params = new URLSearchParams(location.search);
  let tab = params.get('tab') || 'levels';
  const mv = { type: '', from: '', to: '', page: 1 };

  // typed quantities use kg / L for loose goods; the database stores g / ml
  const big = (unit) => (unit === 'g' ? { label: 'kg', f: 1000 } : unit === 'ml' ? { label: 'L', f: 1000 } : { label: 'pc', f: 1 });
  const MV = {
    PURCHASE: ['good', 'Delivery in'], SALE: ['brand', 'Sale'], CUSTOMER_RETURN: ['info', 'Customer return'],
    SUPPLIER_RETURN: ['warn', 'Back to supplier'], DAMAGE: ['bad', 'Damaged'], EXPIRY: ['bad', 'Expired'], ADJUSTMENT: ['warn', 'Count adjustment'],
  };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Stock</h1><p>Stock is held per batch and sold first-expiry-first-out. Every change is written to the movement log.</p></div>
      <div class="page-actions"><a class="btn" href="/stock-counts.html">${raw(icon('check'))}Count stock</a></div>
    </div>
    <div class="grid grid-4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="tabs" role="tablist" id="tabs">
        <button class="tab" data-tab="levels">Stock levels</button>
        <button class="tab" data-tab="near">Expiring soon</button>
        <button class="tab" data-tab="expired">Expired</button>
        <button class="tab" data-tab="moves">Movement log</button>
      </div>
      <div id="body"></div>
    </div>`;

  async function kpis() {
    const s = await api('/inventory/summary');
    const card = (label, v, ic, sub, tone = '') => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon ${tone}">${raw(icon(ic))}</span></div><div class="kpi-value">${v}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
    $('#kpis').innerHTML = [
      card('Stock value', fmt.compactMoney(s.stockValue), 'cash', 'At exact batch cost'),
      card('Low or out of stock', fmt.int(s.lowOrOut), 'alert', 'Products at or below reorder level'),
      card('Expiring within 7 days', fmt.int(s.nearExpiry), 'clock', html`${fmt.money(s.nearExpiryValue)} at cost · sell first or mark down`),
      card('Expired, not written off', fmt.int(s.expired), 'xCircle', html`${fmt.money(s.expiredValue)} · write-offs last 30 days ${fmt.money(s.writeOffs30d)}`),
    ].join('');
  }

  function setTab(t) {
    tab = t;
    $$('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    history.replaceState(null, '', t === 'levels' ? location.pathname : `?tab=${t}`);
    ({ levels, near: () => batches('near'), expired: () => batches('expired'), moves })[t]();
  }

  async function levels() {
    $('#body').innerHTML = '<div class="card-body"><div class="skeleton" style="height:240px"></div></div>';
    const rows = await api('/inventory/stock');
    const STATUS = { OK: ['good', 'In stock'], LOW: ['warn', 'Low'], OUT: ['bad', 'Out'] };
    $('#body').innerHTML = html`
      <div class="toolbar"><div class="grow input-icon">${raw(icon('search'))}<input class="input" id="lq" type="search" placeholder="Filter products…" aria-label="Filter products"></div>
        <span class="muted small">${rows.length} products</span></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Product</th><th class="num">Sellable</th><th class="num">Reorder at</th><th class="num">On order</th><th>Next expiry</th><th class="num">Batches</th><th class="num">Value</th><th>Status</th></tr></thead>
        <tbody id="lrows">${raw(rows.map((r) => {
          const [tone, text] = STATUS[r.status];
          const pct = r.reorderLevel ? Math.min(100, (r.sellableQty / (r.targetStock || r.reorderLevel)) * 100) : 100;
          return html`<tr class="clickable" data-href="/product.html?id=${r.id}" data-q="${(r.name + ' ' + r.code + ' ' + r.categoryPath).toLowerCase()}">
            <td><div class="cell-main">${r.name}</div><div class="cell-sub"><span class="mono">${r.code}</span> · ${r.categoryPath}</div></td>
            <td class="num"><div class="cell-main">${fmt.qty(r.sellableQty, r.unit)}</div><div class="bar ${tone === 'good' ? '' : tone}" style="margin-top:6px;width:90px;margin-left:auto"><span style="width:${pct.toFixed(0)}%"></span></div>
              ${raw(r.expiredQty > 0 ? html`<div class="cell-sub" style="color:var(--bad)">+ ${fmt.qty(r.expiredQty, r.unit)} expired</div>` : '')}</td>
            <td class="num">${fmt.qty(r.reorderLevel, r.unit)}</td>
            <td class="num">${r.onOrderQty > 0 ? fmt.qty(r.onOrderQty, r.unit) : '—'}</td>
            <td>${r.nextExpiry ? fmt.date(r.nextExpiry) : '—'}</td>
            <td class="num">${r.batchCount}</td>
            <td class="num">${fmt.money(r.stockValue)}</td>
            <td><span class="badge ${tone}"><span class="dot"></span>${text}</span></td></tr>`;
        }).join(''))}</tbody></table></div>`;
    $('#lq').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      $$('#lrows tr').forEach((tr) => { tr.hidden = q && !tr.dataset.q.includes(q); });
    });
    $('#lrows').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.href = tr.dataset.href; });
  }

  async function batches(state) {
    $('#body').innerHTML = '<div class="card-body"><div class="skeleton" style="height:240px"></div></div>';
    const rows = await api(`/inventory/batches?state=${state}`);
    const total = rows.reduce((a, b) => a + b.value, 0);
    $('#body').innerHTML = rows.length ? html`
      <div class="toolbar"><span class="muted small grow">${state === 'near'
        ? 'These batches are sold first (FEFO). Phase 9 adds markdown suggestions for them.'
        : 'Expired batches can never be sold (FR-INV-04). Write them off so the loss is recorded.'}</span>
        <strong class="small">${rows.length} batches · ${fmt.money(total)} at cost</strong></div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Product</th><th>Batch</th><th>Expiry</th><th class="num">Quantity</th><th class="num">Value</th><th>Supplier</th><th class="actions"></th></tr></thead>
        <tbody>${raw(rows.map((b) => html`<tr>
          <td><a class="cell-main" href="/product.html?id=${b.productId}">${b.name}</a><div class="cell-sub mono">${b.code}</div></td>
          <td class="mono">B-${b.id}</td>
          <td>${fmt.date(b.expiry)} <span class="badge ${b.daysLeft < 0 ? 'bad' : b.daysLeft <= 3 ? 'bad' : 'warn'}">${b.daysLeft < 0 ? `${-b.daysLeft} days ago` : b.daysLeft === 0 ? 'Today' : `${b.daysLeft} days left`}</span>
            ${raw(b.markdownStatus ? html` <span class="badge info">Markdown ${b.markdownStatus.toLowerCase()} ${b.markdownPct}%</span>` : '')}</td>
          <td class="num cell-main">${fmt.qty(b.qty, b.unit)}</td>
          <td class="num">${fmt.money(b.value)}</td>
          <td>${b.supplier || '<span class="muted">Opening stock</span>'}</td>
          <td class="actions">${raw(canWriteOff ? html`<button class="btn btn-sm ${state === 'expired' ? 'btn-danger' : 'btn-ghost'}" data-wo="${b.id}">Write off</button>` : '')}</td></tr>`).join(''))}</tbody>
      </table></div>`
      : html`<div class="empty">${raw(icon('checkCircle'))}<strong>${state === 'near' ? 'Nothing expiring soon' : 'No expired stock'}</strong>All clear.</div>`;
    $$('[data-wo]').forEach((btn) => btn.addEventListener('click', () => writeOff(rows.find((b) => b.id === Number(btn.dataset.wo)), state)));
  }

  async function writeOff(b, state) {
    const u = big(b.unit);
    const ok = await modal({
      title: `Write off: ${b.name}`, subtitle: `Batch B-${b.id} · ${fmt.qty(b.qty, b.unit)} in stock · expires ${fmt.date(b.expiry)}`, submitText: 'Write off', danger: true,
      body: html`<div class="form-grid">
        <div class="field"><label for="wq">Quantity</label><div class="input-group"><input class="input" id="wq" name="qty" type="number" step="any" min="0" max="${b.qty / u.f}" value="${state === 'expired' ? b.qty / u.f : ''}" required><span class="addon">${u.label}</span></div></div>
        <div class="field"><label for="wr">Reason</label><select class="select" id="wr" name="reason">
          <option value="EXPIRED" ${raw(state === 'expired' ? 'selected' : '')}>Expired</option><option value="DAMAGED" ${raw(state !== 'expired' ? 'selected' : '')}>Damaged</option><option value="MISSING">Missing</option></select></div>
        <div class="field full"><label for="wn">Note</label><input class="input" id="wn" name="note" placeholder="Optional, e.g. found broken on shelf"></div></div>
        <p class="hint muted small">The cost (${fmt.money2(b.cost * u.f)} per ${u.label}) is counted as a loss in profit & loss.</p>`,
      onSubmit: (f) => api('/inventory/write-offs', { method: 'POST', body: { batchId: b.id, qty: Number(f.qty.value) * u.f, reason: f.reason.value, note: f.note.value } }),
    });
    if (ok) { toast('Stock written off.'); kpis(); setTab(state); }
  }

  async function moves() {
    $('#body').innerHTML = html`
      <div class="toolbar">
        <select class="select" id="mt" style="width:200px" aria-label="Type"><option value="">All movement types</option>
          ${raw(Object.entries(MV).map(([k, [, l]]) => html`<option value="${k}" ${raw(mv.type === k ? 'selected' : '')}>${l}</option>`).join(''))}</select>
        <div class="row"><input class="input" type="date" id="mf" value="${mv.from}" aria-label="From" style="width:160px"><span class="muted">to</span><input class="input" type="date" id="mtt" value="${mv.to}" aria-label="To" style="width:160px"></div>
        <span class="grow"></span><span class="muted small" id="mcount"></span>
      </div>
      <div class="table-wrap"><table class="table compact">
        <thead><tr><th>Time</th><th>Product</th><th>Type</th><th class="num">Quantity</th><th class="num">Value at cost</th><th>Reference</th><th>By</th></tr></thead>
        <tbody id="mrows"><tr><td colspan="7"><div class="skeleton" style="height:200px"></div></td></tr></tbody></table></div>
      <div class="card-foot"><span class="muted small">Stock of a batch = the sum of its movements (FR-INV-03)</span><div class="pager">
        <button class="btn btn-sm" id="mprev" aria-label="Previous page">${raw(icon('chevronLeft'))}</button><span class="small" id="mpage"></span>
        <button class="btn btn-sm" id="mnext" aria-label="Next page">${raw(icon('chevronRight'))}</button></div></div>`;
    const load = async () => {
      const qs = new URLSearchParams(Object.entries(mv).filter(([, v]) => v)).toString();
      const res = await api(`/inventory/movements?${qs}`);
      const pages = Math.max(1, Math.ceil(res.total / res.limit));
      $('#mcount').textContent = `${fmt.int(res.total)} movements`;
      $('#mpage').textContent = `Page ${res.page} of ${fmt.int(pages)}`;
      $('#mprev').disabled = res.page <= 1;
      $('#mnext').disabled = res.page >= pages;
      $('#mrows').innerHTML = res.rows.length ? res.rows.map((m) => {
        const [tone, label] = MV[m.type];
        return html`<tr><td>${fmt.dateTime(m.time)}</td>
          <td><div class="cell-main">${m.name}</div><div class="cell-sub mono">B-${m.batchId}</div></td>
          <td><span class="badge ${tone}">${label}</span>${raw(m.reason ? html` <span class="cell-sub">${m.reason.toLowerCase().replace('_', ' ')}</span>` : '')}</td>
          <td class="num cell-main" style="color:${m.quantity > 0 ? 'var(--good)' : 'var(--text)'}">${m.quantity > 0 ? '+' : '−'}${fmt.qty(Math.abs(m.quantity), m.unit)}</td>
          <td class="num">${fmt.money(Math.abs(m.value))}</td>
          <td class="mono small">${m.reference || '—'}${raw(m.note ? html`<div class="cell-sub" style="font-family:var(--font)">${m.note}</div>` : '')}</td>
          <td>${m.user}</td></tr>`;
      }).join('') : html`<tr><td colspan="7"><div class="empty">No movements match.</div></td></tr>`;
    };
    $('#mt').addEventListener('change', (e) => { mv.type = e.target.value; mv.page = 1; load(); });
    $('#mf').addEventListener('change', (e) => { mv.from = e.target.value; mv.page = 1; load(); });
    $('#mtt').addEventListener('change', (e) => { mv.to = e.target.value; mv.page = 1; load(); });
    $('#mprev').addEventListener('click', () => { mv.page--; load(); });
    $('#mnext').addEventListener('click', () => { mv.page++; load(); });
    load().catch((err) => toast(err.message, 'bad'));
  }

  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
  kpis().catch(() => {});
  setTab(tab);
})();
