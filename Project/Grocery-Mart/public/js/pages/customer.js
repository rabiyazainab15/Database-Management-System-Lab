/* global GM */
// One customer: tier progress, points lots (earned / used / expired), purchase history (FR-CUS-02..04).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, barChart } = GM;
  await GM.layout.init({ title: 'Customer', crumb: 'Sales' });
  const page = $('#page');
  const id = Number(new URLSearchParams(location.search).get('id'));
  const TIER_TONE = { Platinum: 'info', Gold: 'warn', Silver: 'brand', Regular: '' };
  let c;
  let tab = 'bills';

  async function load() {
    c = await api(`/customers/${id}`);
    $('.crumbs strong').textContent = c.name || c.phone;
    document.title = `${c.name || c.phone} · Grocery Mart`;
    render();
  }

  function render() {
    const next = c.tiers.find((t) => t.min > c.spend3m);
    const cur = [...c.tiers].reverse().find((t) => t.min <= c.spend3m);
    const pct = next ? Math.min(100, ((c.spend3m - (cur ? cur.min : 0)) / (next.min - (cur ? cur.min : 0))) * 100) : 100;
    const kpi = (label, v, ic, sub) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(ic))}</span></div><div class="kpi-value" style="font-size:22px">${v}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
    page.innerHTML = html`
      <div class="page-head">
        <div class="prod-head"><span class="avatar" style="width:56px;height:56px;font-size:18px">${fmt.initials(c.name || '#')}</span>
          <div><h1>${c.name || 'Customer'}</h1><p class="mono">${c.phone}</p>
            <div class="badges"><span class="badge ${TIER_TONE[c.tier] ?? ''}">${c.tier}</span><span class="badge">Customer since ${fmt.date(c.createdAt)}</span></div></div></div>
        <div class="page-actions"><a class="btn" href="/customers.html">${raw(icon('chevronLeft'))}All customers</a><button class="btn" id="edit">${raw(icon('edit'))}Edit</button></div>
      </div>
      <div class="grid grid-4" style="margin-bottom:16px">
        ${raw(kpi('Points balance', fmt.int(c.points), 'sparkles', c.pointsSummary.expiringSoon ? html`<span class="badge warn">${fmt.int(c.pointsSummary.expiringSoon)} expire within 30 days</span>` : `worth ${fmt.money(c.points)}`))}
        ${raw(kpi('Spend, last 3 months', fmt.money(c.spend3m), 'trend', next ? html`<div style="width:100%"><div class="bar" style="margin:4px 0"><span style="width:${pct.toFixed(0)}%"></span></div>${fmt.money(next.min - c.spend3m)} more for ${next.name}</div>` : 'Top tier reached'))}
        ${raw(kpi('Visits', fmt.int(c.totals.visits), 'receipt', `average bill ${fmt.money(c.totals.avgBill)}`))}
        ${raw(kpi('Lifetime spend', fmt.compactMoney(c.totals.lifetime), 'cash', `${fmt.int(c.pointsSummary.earned)} points earned · ${fmt.int(c.pointsSummary.used)} used`))}
      </div>
      <div class="grid grid-3" style="margin-bottom:16px">
        <div class="card span-2"><div class="card-head"><div><h2>Monthly spending</h2><p>Last 12 months</p></div></div><div class="card-body"><div id="chart"></div></div></div>
        <div class="card"><div class="card-head"><div><h2>Buys most often</h2></div></div>
          <div class="card-body flush">${raw(c.favourites.length ? html`<ul class="list">${raw(c.favourites.map((p, i) => html`<li><span class="avatar" style="width:28px;height:28px;font-size:12px">${i + 1}</span><div class="grow"><div class="title">${p.name}</div><div class="meta">${p.times} times</div></div><strong class="tabular">${fmt.money(p.spend)}</strong></li>`).join(''))}</ul>` : '<div class="empty">No purchases yet.</div>')}</div></div>
      </div>
      <div class="card">
        <div class="tabs" id="tabs">
          <button class="tab" data-tab="bills">Purchase history<span class="count">${c.bills.length}</span></button>
          <button class="tab" data-tab="points">Points<span class="count">${c.lots.length}</span></button>
        </div>
        <div id="body"></div>
      </div>`;

    const months = [];
    const d = new Date(); d.setDate(1);
    for (let i = 11; i >= 0; i--) {
      const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
      const key = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
      const hit = c.monthly.find((x) => x.month === key);
      months.push({ label: m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), short: m.toLocaleDateString('en-GB', { month: 'short' }), value: hit ? hit.spend : 0, bills: hit ? hit.bills : 0, muted: i === 0 });
    }
    barChart($('#chart'), months, { height: 200, label: 'Spend', sub: { label: 'Bills', format: (x) => fmt.int(x.bills) } });
    $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; showTab(); } });
    $('#edit').addEventListener('click', edit);
    showTab();
  }

  function showTab() {
    $$('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    if (tab === 'bills') {
      $('#body').innerHTML = c.bills.length ? html`<div class="table-wrap"><table class="table">
        <thead><tr><th>Bill</th><th>Date</th><th class="num">Items</th><th class="num">Saved</th><th class="num">Total</th><th class="num">Points</th><th></th></tr></thead>
        <tbody>${raw(c.bills.map((b) => html`<tr>
          <td class="mono cell-main">${b.billNo} ${raw(b.status === 'VOIDED' ? '<span class="badge bad" style="font-family:var(--font)">Cancelled</span>' : '')}</td>
          <td>${fmt.dateTime(b.time)}</td><td class="num">${b.items}</td><td class="num">${b.discount > 0 ? fmt.money(b.discount) : '—'}</td>
          <td class="num cell-main">${fmt.money(b.total)}</td>
          <td class="num">${raw(b.pointsEarned ? html`<span style="color:var(--good)">+${b.pointsEarned}</span>` : '')}${raw(b.pointsUsed ? html` <span style="color:var(--bad)">−${b.pointsUsed}</span>` : '')}</td>
          <td class="actions"><a class="btn btn-ghost btn-sm" href="/receipt.html?bill=${encodeURIComponent(b.billNo)}" target="_blank" rel="noopener">Receipt</a></td></tr>`).join(''))}</tbody></table></div>`
        : '<div class="empty">No purchases yet.</div>';
    } else {
      const STATE = { ACTIVE: ['good', 'Active'], USED: ['', 'Used'], EXPIRED: ['bad', 'Expired'] };
      $('#body').innerHTML = c.lots.length ? html`<div class="toolbar"><span class="muted small">Each bill gives a lot of points. Points are spent from the lot that expires first (BR-14).</span></div>
        <div class="table-wrap"><table class="table compact">
        <thead><tr><th>From bill</th><th>Earned on</th><th>Expires</th><th class="num">Earned</th><th class="num">Left</th><th>State</th></tr></thead>
        <tbody>${raw(c.lots.map((l) => html`<tr><td class="mono">${l.billNo}</td><td>${fmt.date(l.earnedOn)}</td><td>${fmt.date(l.expiresOn)}</td>
          <td class="num">${l.earned}</td><td class="num cell-main">${l.remaining}</td><td><span class="badge ${STATE[l.state][0]}">${STATE[l.state][1]}</span></td></tr>`).join(''))}</tbody></table></div>`
        : '<div class="empty">No points yet.</div>';
    }
  }

  async function edit() {
    const ok = await modal({ title: 'Edit customer',
      body: html`<div class="field"><label for="e-p">Phone</label><input class="input" id="e-p" name="phone" value="${c.phone}" required></div>
                 <div class="field"><label for="e-n">Name</label><input class="input" id="e-n" name="name" value="${c.name || ''}"></div>`,
      onSubmit: (f) => api(`/customers/${id}`, { method: 'PUT', body: { phone: f.phone.value, name: f.name.value } }) });
    if (ok) { toast('Customer saved.'); load(); }
  }

  load().catch((err) => { page.innerHTML = html`<div class="card"><div class="empty">${raw(icon('alert'))}<strong>Could not load customer</strong>${err.message}</div></div>`; });
})();
