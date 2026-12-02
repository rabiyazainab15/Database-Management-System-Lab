/* global GM */
// Customers (FR-CUS-01..04): search, loyalty tier from 3-month spending, points balance.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, toast } = GM;
  await GM.layout.init({ title: 'Customers', crumb: 'Sales' });
  const page = $('#page');
  const f = { q: '', tier: '', sort: 'spend' };
  const TIER_TONE = { Platinum: 'info', Gold: 'warn', Silver: 'brand', Regular: '' };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Customers</h1><p>Customers who give their phone number earn 1 point per Rs 100. Points expire after 180 days, oldest first. Tiers come from the last 3 months of spending.</p></div>
    </div>
    <div class="grid grid-4" id="kpis" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="toolbar">
        <div class="grow input-icon">${raw(icon('search'))}<input class="input" id="q" type="search" placeholder="Phone or name…" aria-label="Search customers"></div>
        <div class="chips" id="tiers" role="group" aria-label="Tier"></div>
        <select class="select" id="sort" style="width:200px" aria-label="Sort">
          <option value="spend">Top spenders (3 months)</option><option value="points">Most points</option><option value="recent">Recent visit</option><option value="name">Name</option>
        </select>
      </div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Customer</th><th>Tier</th><th class="num">Spend, 3 months</th><th class="num">Points</th><th class="num">Visits</th><th class="num">Lifetime</th><th>Last visit</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table></div>
    </div>`;

  let first = true;
  async function load() {
    const d = await api(`/customers?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`);
    if (first) {
      first = false;
      const count = (t) => (d.tiers.find((x) => x.tier === t) || { n: 0 }).n;
      const total = d.tiers.reduce((a, t) => a + t.n, 0);
      const card = (label, v, ic, sub) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(ic))}</span></div><div class="kpi-value">${v}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
      $('#kpis').innerHTML = [
        card('Registered customers', fmt.int(total), 'users', `${fmt.int(count('Platinum') + count('Gold') + count('Silver'))} in a loyalty tier`),
        card('Points outstanding', fmt.int(d.points.outstanding), 'sparkles', `= ${fmt.money(d.points.outstanding)} the mart owes in discounts`),
        card('Expiring in 30 days', fmt.int(d.points.expiring30), 'clock', 'Oldest points expire first (BR-14)'),
        card('Tier rules', d.tierRules.map((t) => t.name[0]).join(' · '), 'shield', d.tierRules.map((t) => html`${t.name} ${fmt.compactMoney(t.min)}+`).join(' · ')),
      ].join('');
      $('#tiers').innerHTML = ['', 'Platinum', 'Gold', 'Silver', 'Regular'].map((t) =>
        html`<button class="chip" data-t="${t}" aria-pressed="${String(t === f.tier)}">${t || 'All'} <span class="muted">${t ? count(t) : total}</span></button>`).join('');
    }
    $('#rows').innerHTML = d.rows.length ? d.rows.map((c) => html`<tr class="clickable" data-id="${c.id}">
      <td><div class="person"><span class="avatar">${fmt.initials(c.name || '#')}</span><div><div class="cell-main">${c.name || 'No name'}</div><div class="cell-sub mono">${c.phone}</div></div></div></td>
      <td><span class="badge ${TIER_TONE[c.tier] ?? ''}">${c.tier}</span></td>
      <td class="num cell-main">${fmt.money(c.spend3m)}</td><td class="num">${fmt.int(c.points)}</td>
      <td class="num">${fmt.int(c.visits)}</td><td class="num">${fmt.money(c.lifetime)}</td>
      <td>${c.lastVisit ? fmt.ago(c.lastVisit) : '—'}</td><td class="actions">${raw(icon('chevronRight', 'muted'))}</td></tr>`).join('')
      : html`<tr><td colspan="8"><div class="empty">${raw(icon('users'))}<strong>No customers found</strong>New customers are added at the billing counter.</div></td></tr>`;
  }

  let timer;
  $('#q').addEventListener('input', (e) => { f.q = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(load, 250); });
  $('#sort').addEventListener('change', (e) => { f.sort = e.target.value; load(); });
  $('#tiers').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    f.tier = b.dataset.t;
    $$('#tiers .chip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
    load();
  });
  $('#rows').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.href = `/customer.html?id=${tr.dataset.id}`; });
  load().catch((err) => toast(err.message, 'bad'));
})();
