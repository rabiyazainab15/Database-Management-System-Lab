/* global GM */
// Reports (FR-REP-01..12, FR-REP-14). Pick a period; everything is compared with the period
// before and the same dates last year. Profit uses the exact cost of the batches sold (BR-10).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, delta, toast, barChart, csv } = GM;
  await GM.layout.init({ title: 'Reports', crumb: 'Insights' });
  const page = $('#page');
  const params = new URLSearchParams(location.search);
  let tab = params.get('tab') || 'overview';
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const PRESETS = {
    today: ['Today', ymd(now), ymd(now)],
    yesterday: ['Yesterday', ymd(yest), ymd(yest)],
    week: ['Last 7 days', ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), ymd(now)],
    month: ['This month', ymd(new Date(now.getFullYear(), now.getMonth(), 1)), ymd(now)],
    lastmonth: ['Last month', ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)), ymd(new Date(now.getFullYear(), now.getMonth(), 0))],
    quarter: ['Last 3 months', ymd(new Date(now.getFullYear(), now.getMonth() - 3, now.getDate())), ymd(now)],
    year: ['Last 12 months', ymd(new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1)), ymd(now)],
  };
  const r = { from: params.get('from') || PRESETS.lastmonth[1], to: params.get('to') || PRESETS.lastmonth[2] };
  const METHOD = { CASH: 'Cash', CARD: 'Card', JAZZCASH: 'JazzCash', EASYPAISA: 'Easypaisa', BANK_TRANSFER: 'Bank transfer', POINTS: 'Loyalty points' };
  const pct = (v) => `${(Number(v) || 0).toFixed(1)}%`;

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Reports</h1><p>Sales, profit and stock for any period, compared with the period before and the same dates last year.</p></div>
      <div class="page-actions"><button class="btn" id="print">${raw(icon('receipt'))}Print</button></div>
    </div>
    <div class="period-bar">
      <div class="segmented" id="presets">${raw(Object.entries(PRESETS).map(([k, [l]]) => html`<button data-p="${k}">${l}</button>`).join(''))}</div>
      <div class="row"><input class="input" type="date" id="from" aria-label="From" style="width:160px"><span class="muted">to</span><input class="input" type="date" id="to" aria-label="To" style="width:160px"></div>
    </div>
    <div class="card">
      <div class="tabs" id="tabs">${raw([['overview', 'Overview'], ['pnl', 'Profit & loss'], ['breakdown', 'Sales breakdown'], ['products', 'Products'], ['seasonal', 'Seasonal'], ['stock', 'Stock & tax'], ['shifts', 'Cashier shifts']]
        .map(([k, l]) => html`<button class="tab" data-tab="${k}">${l}</button>`).join(''))}</div>
      <div id="body"></div>
    </div>`;

  const q = () => `from=${r.from}&to=${r.to}`;
  function syncPeriod() {
    $('#from').value = r.from; $('#to').value = r.to;
    $$('#presets button').forEach((b) => { const p = PRESETS[b.dataset.p]; b.setAttribute('aria-pressed', String(p[1] === r.from && p[2] === r.to)); });
    history.replaceState(null, '', `?tab=${tab}&${q()}`);
  }
  const loading = () => { $('#body').innerHTML = '<div class="card-body"><div class="skeleton" style="height:320px"></div></div>'; };
  const kpi = (label, value, sub) => html`<div class="card kpi"><span class="kpi-label">${label}</span><div class="kpi-value" style="font-size:22px">${value}</div><div class="kpi-sub">${raw(sub)}</div></div>`;
  const vs = (cur, prev, ly, opts) => html`${raw(delta(cur, prev, opts))} vs previous · ${raw(delta(cur, ly, opts))} vs last year`;
  const exportBtn = (id) => html`<button class="btn btn-sm" id="${id}">${raw(icon('arrowDown'))}Export CSV</button>`;

  async function setTab(t) {
    tab = t;
    $$('#tabs .tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    syncPeriod();
    loading();
    try { await ({ overview, pnl, breakdown, products, seasonal, stock, shifts })[t](); } catch (err) { toast(err.message, 'bad'); }
  }

  // ---------- overview (FR-REP-01/03/06/11/14) ----------
  async function overview() {
    const d = await api(`/reports/summary?${q()}`);
    const c = d.current, p = d.previous, l = d.lastYear;
    const series = d.trend.rows.map((x) => ({
      label: d.trend.byMonth ? new Date(`${x.k}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : fmt.date(x.k),
      short: d.trend.byMonth ? new Date(`${x.k}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short' }) : fmt.dayShort(x.k),
      value: x.sales, bills: x.bills }));
    const payTotal = d.payments.reduce((a, x) => a + x.amount, 0);
    const topMax = Math.max(1, ...d.top.map((x) => x.revenue));
    $('#body').innerHTML = html`
      <div class="card-body">
        <div class="grid grid-4" style="margin-bottom:16px">
          ${raw(kpi('Net sales (excl. GST)', fmt.compactMoney(c.netSales), vs(c.netSales, p.netSales, l.netSales)))}
          ${raw(kpi('Gross profit', fmt.compactMoney(c.grossProfit), html`${pct(c.grossMargin)} margin · ${raw(delta(c.grossProfit, p.grossProfit))} vs previous`))}
          ${raw(kpi('Bills', fmt.int(c.bills), html`avg bill ${fmt.money(c.avgBill)} · ${raw(delta(c.bills, p.bills))} vs previous`))}
          ${raw(kpi('Net profit', `${c.netProfit < 0 ? '−' : ''}${fmt.compactMoney(Math.abs(c.netProfit))}`, html`after write-offs and expenses · ${raw(delta(c.netProfit, p.netProfit))}`))}
        </div>
        <div class="grid grid-4" style="margin-bottom:16px">
          ${raw(kpi('Gross sales', fmt.compactMoney(c.gross), `${fmt.int(c.lines)} items sold`))}
          ${raw(kpi('Discounts given', fmt.compactMoney(c.discounts), `${pct(c.gross ? (c.discounts / c.gross) * 100 : 0)} of gross`))}
          ${raw(kpi('GST collected', fmt.compactMoney(c.tax), 'Included in the prices'))}
          ${raw(kpi('Refunds', fmt.compactMoney(c.refunds), 'Returns and cancelled bills'))}
        </div>
        <div class="grid grid-3">
          <div class="card span-2"><div class="card-head"><div><h2>Sales trend</h2><p>${d.trend.byMonth ? 'Per month' : 'Per day'}, including GST</p></div></div><div class="card-body"><div id="trend"></div></div></div>
          <div class="card"><div class="card-head"><div><h2>Payments by method</h2><p>FR-REP-03</p></div></div>
            <div class="card-body flush" style="padding-bottom:12px">${raw(d.payments.map((m) => html`<div class="hbar"><span>${METHOD[m.method] || m.method}</span>
              <div class="track"><span style="width:${((m.amount / payTotal) * 100).toFixed(1)}%"></span></div><strong class="tabular">${pct((m.amount / payTotal) * 100)}</strong></div>`).join(''))}
              <p class="muted small" style="padding:6px 20px 0">Online ${pct((d.payments.filter((m) => m.online).reduce((a, m) => a + m.amount, 0) / payTotal) * 100)} · cash ${pct(((d.payments.find((m) => m.method === 'CASH') || { amount: 0 }).amount / payTotal) * 100)}</p></div></div>
        </div>
        <div class="grid grid-2" style="margin-top:16px">
          <div class="card"><div class="card-head"><div><h2>Top products</h2><p>By revenue</p></div></div>
            <div class="card-body flush" style="padding-bottom:12px">${raw(d.top.map((x) => html`<div class="hbar"><span class="title" style="font-weight:600">${x.name}</span>
              <div class="track"><span style="width:${((x.revenue / topMax) * 100).toFixed(1)}%"></span></div><strong class="tabular">${fmt.compactMoney(x.revenue)}</strong></div>`).join(''))}</div></div>
          <div class="card"><div class="card-head"><div><h2>Tax collected by class</h2><p>FR-REP-11</p></div></div>
            <div class="table-wrap"><table class="table compact"><thead><tr><th>Class</th><th class="num">Taxable sales</th><th class="num">GST</th></tr></thead>
            <tbody>${raw(d.taxes.map((t) => html`<tr><td>${t.name} (${fmt.num(t.rate)}%)</td><td class="num">${fmt.money(t.taxable)}</td><td class="num cell-main">${fmt.money(t.tax)}</td></tr>`).join(''))}</tbody></table></div></div>
        </div>
      </div>`;
    if (series.length) barChart($('#trend'), series, { label: 'Sales', height: 230, sub: { label: 'Bills', format: (x) => fmt.int(x.bills) } });
  }

  // ---------- profit & loss (FR-REP-04/09/14) ----------
  async function pnl() {
    const [d, months] = await Promise.all([api(`/reports/summary?${q()}`), api('/reports/pnl-monthly')]);
    const c = d.current;
    const line = (label, v, cls = '', note = '') => html`<tr class="${cls}"><td>${label}${raw(note ? html` <span class="muted small">${note}</span>` : '')}</td><td>${v < 0 ? '−' : ''}${fmt.money2(Math.abs(v))}</td></tr>`;
    $('#body').innerHTML = html`
      <div class="grid grid-3" style="padding:16px 20px">
        <div class="card"><div class="card-head"><div><h2>Profit & loss</h2><p>${fmt.date(r.from)} – ${fmt.date(r.to)}</p></div>${raw(exportBtn('exp-pnl'))}</div>
          <table class="statement" style="margin-top:12px">
            ${raw(line('Gross sales (incl. GST)', c.total + c.discounts))}
            ${raw(line('− Discounts', -c.discounts, 'sub'))}
            ${raw(line('− GST collected for government', -c.tax, 'sub'))}
            ${raw(line('− Refunds (excl. GST)', -(c.total - c.tax - c.netSales), 'sub'))}
            ${raw(line('Net sales', c.netSales, 'total'))}
            ${raw(line('− Cost of goods sold', -c.cogs, 'sub', 'exact batch cost'))}
            ${raw(line('Gross profit', c.grossProfit, 'total', pct(c.grossMargin)))}
            ${raw(line('− Expired & damaged stock', -c.writeOffs, 'sub'))}
            ${raw(line('− Stock count differences', -c.countLoss, 'sub'))}
            ${raw(line('− Operating expenses', -c.expenses, 'sub', 'rent, salaries, electricity…'))}
            ${raw(line(c.netProfit >= 0 ? 'Net profit' : 'Net loss', c.netProfit, 'grand', c.netSales ? pct((c.netProfit / c.netSales) * 100) : ''))}
          </table></div>
        <div class="card span-2"><div class="card-head"><div><h2>Profit by month</h2><p>Net profit per month (red = loss) with gross profit as a line</p></div>${raw(exportBtn('exp-months'))}</div>
          <div class="card-body"><div id="pchart"></div></div>
          <div class="table-wrap"><table class="table compact">
            <thead><tr><th>Month</th><th class="num">Net sales</th><th class="num">Gross profit</th><th class="num">Margin</th><th class="num">Write-offs</th><th class="num">Expenses</th><th class="num">Net profit</th><th class="num">Money in</th><th class="num">Money out</th></tr></thead>
            <tbody>${raw(months.map((m) => html`<tr><td>${new Date(`${m.month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</td>
              <td class="num">${fmt.compactMoney(m.netSales)}</td><td class="num">${fmt.compactMoney(m.grossProfit)}</td><td class="num">${pct(m.grossMargin)}</td>
              <td class="num">${fmt.compactMoney(m.writeOffs + m.countLoss)}</td><td class="num">${fmt.compactMoney(m.expenses)}</td>
              <td class="num cell-main" style="color:${m.netProfit < 0 ? 'var(--bad)' : 'inherit'}">${m.netProfit < 0 ? '−' : ''}${fmt.compactMoney(Math.abs(m.netProfit))}</td>
              <td class="num">${fmt.compactMoney(m.moneyIn)}</td><td class="num">${fmt.compactMoney(m.moneyOut)}</td></tr>`).join(''))}</tbody></table></div></div>
      </div>`;
    const mlabel = (m) => new Date(`${m.month}-01T00:00:00`);
    barChart($('#pchart'), months.map((m, i) => ({ label: mlabel(m).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), short: mlabel(m).toLocaleDateString('en-GB', { month: 'short' }), value: m.netProfit, muted: i === months.length - 1 })),
      { label: 'Net profit', barLabel: 'Net profit', height: 240, line: { label: 'Gross profit', values: months.map((m) => m.grossProfit) } });
    $('#exp-months').addEventListener('click', () => csv('profit-by-month.csv', months, [['Month', (m) => m.month], ['Net sales', (m) => m.netSales.toFixed(2)],
      ['COGS', (m) => m.cogs.toFixed(2)], ['Gross profit', (m) => m.grossProfit.toFixed(2)], ['Write-offs', (m) => (m.writeOffs + m.countLoss).toFixed(2)],
      ['Expenses', (m) => m.expenses.toFixed(2)], ['Net profit', (m) => m.netProfit.toFixed(2)], ['Money in', (m) => m.moneyIn], ['Money out', (m) => m.moneyOut]]));
    $('#exp-pnl').addEventListener('click', () => csv(`profit-loss-${r.from}-to-${r.to}.csv`, [c], [['Net sales', (x) => x.netSales.toFixed(2)], ['COGS', (x) => x.cogs.toFixed(2)],
      ['Gross profit', (x) => x.grossProfit.toFixed(2)], ['Write-offs', (x) => x.writeOffs.toFixed(2)], ['Count differences', (x) => x.countLoss.toFixed(2)], ['Expenses', (x) => x.expenses], ['Net profit', (x) => x.netProfit.toFixed(2)]]));
  }

  // ---------- breakdown (FR-REP-02/05) ----------
  let by = 'department';
  async function breakdown() {
    const d = await api(`/reports/breakdown?${q()}&by=${by}`);
    const lowMargin = (m) => m < 10;
    $('#body').innerHTML = html`
      <div class="toolbar"><div class="segmented" id="by">${raw([['department', 'Department'], ['category', 'Category'], ['product', 'Product'], ['cashier', 'Cashier'], ['counter', 'Counter'], ['hour', 'Hour of day'], ['weekday', 'Weekday']]
        .map(([k, l]) => html`<button data-by="${k}" aria-pressed="${String(k === by)}">${l}</button>`).join(''))}</div><span class="grow"></span>${raw(exportBtn('exp'))}</div>
      ${raw(['hour', 'weekday'].includes(by) ? '<div class="card-body"><div id="bchart"></div></div>' : '')}
      <div class="table-wrap"><table class="table compact">
        <thead><tr><th>${by[0].toUpperCase() + by.slice(1)}</th><th class="num">Bills</th>${raw(by === 'product' ? '<th class="num">Sold</th>' : '')}<th class="num">Net sales</th><th>Share</th><th class="num">Discounts</th><th class="num">Cost</th><th class="num">Profit</th><th class="num">Margin</th></tr></thead>
        <tbody>${raw(d.rows.map((x) => html`<tr><td class="cell-main">${x.label}</td><td class="num">${fmt.int(x.bills)}</td>${raw(by === 'product' ? html`<td class="num">${fmt.qty(x.qty, x.unit)}</td>` : '')}
          <td class="num">${fmt.money(x.netSales)}</td><td><div class="bar" style="width:90px"><span style="width:${x.share.toFixed(1)}%"></span></div></td>
          <td class="num">${fmt.money(x.discounts)}</td><td class="num">${fmt.money(x.cogs)}</td><td class="num cell-main">${fmt.money(x.profit)}</td>
          <td class="num">${raw(lowMargin(x.margin) ? html`<span class="badge warn">${pct(x.margin)}</span>` : pct(x.margin))}</td></tr>`).join(''))}</tbody></table></div>
      <div class="card-foot"><span class="muted small">Margin = profit ÷ net sales. Below 10% is highlighted (FR-REP-05).</span></div>`;
    if (['hour', 'weekday'].includes(by)) {
      barChart($('#bchart'), d.rows.map((x) => ({ label: x.label, short: by === 'hour' ? x.label.slice(0, 2) : x.label.slice(0, 3), value: x.netSales, bills: x.bills })),
        { label: 'Net sales', height: 200, sub: { label: 'Bills', format: (x) => fmt.int(x.bills) } });
    }
    $$('#by [data-by]').forEach((b) => b.addEventListener('click', () => { by = b.dataset.by; loading(); breakdown(); }));
    $('#exp').addEventListener('click', () => csv(`sales-by-${by}-${r.from}-to-${r.to}.csv`, d.rows, [[by, (x) => x.label], ['Bills', (x) => x.bills],
      ['Net sales', (x) => x.netSales.toFixed(2)], ['Discounts', (x) => x.discounts.toFixed(2)], ['Cost', (x) => Number(x.cogs).toFixed(2)], ['Profit', (x) => Number(x.profit).toFixed(2)], ['Margin %', (x) => x.margin.toFixed(1)]]));
  }

  // ---------- products (FR-REP-07) ----------
  async function products() {
    const d = await api(`/reports/products?${q()}`);
    const list = (title, sub, rows, value) => html`<div class="card"><div class="card-head"><div><h2>${title}</h2><p>${sub}</p></div></div>
      <div class="card-body flush"><ul class="list">${raw(rows.map((x, i) => html`<li><span class="avatar" style="width:26px;height:26px;font-size:11px">${i + 1}</span>
        <div class="grow"><div class="title"><a href="/product.html?id=${x.id}">${x.name}</a></div><div class="meta">${fmt.qty(x.qty, x.unit)} sold · ${pct(x.margin)} margin</div></div><strong class="tabular">${value(x)}</strong></li>`).join('') || '<li class="muted">No data</li>')}</ul></div></div>`;
    $('#body').innerHTML = html`<div class="card-body stack">
      <div class="grid grid-2">
        ${raw(list('Best sellers by quantity', 'Most sold', d.bestQty, (x) => fmt.money(x.revenue)))}
        ${raw(list('Most profitable', 'Highest profit', d.bestProfit, (x) => fmt.money(x.profit)))}
        ${raw(list('Slowest sellers', 'Least sold', d.worstQty, (x) => fmt.money(x.revenue)))}
        ${raw(list('Lowest margin', 'Check their cost or price (FR-REP-05)', d.lowMargin, (x) => pct(x.margin)))}
      </div>
      <div class="card"><div class="card-head"><div><h2>Dead stock</h2><p>In stock but not sold for ${d.deadDays} days</p></div></div>
        ${raw(d.dead.length ? html`<div class="table-wrap"><table class="table compact"><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Value</th><th>Last sale</th></tr></thead>
          <tbody>${raw(d.dead.map((x) => html`<tr><td class="cell-main"><a href="/product.html?id=${x.id}">${x.name}</a></td><td class="num">${fmt.qty(x.qty, x.unit)}</td><td class="num">${fmt.money(x.value)}</td><td>${x.lastSale ? fmt.date(x.lastSale) : 'Never'}</td></tr>`).join(''))}</tbody></table></div>`
          : '<div class="empty">No dead stock. Everything sold in the last few weeks.</div>')}</div></div>`;
  }

  // ---------- seasonal (FR-REP-08) ----------
  async function seasonal() {
    const d = await api('/reports/seasonal');
    const events = d.events.map((e) => e.name);
    $('#body').innerHTML = html`<div class="card-body stack">
      <div class="grid grid-2">
        <div class="card"><div class="card-head"><div><h2>Sales per day by weekday</h2><p>Last 12 months, average per day</p></div></div><div class="card-body"><div id="wd"></div></div></div>
        <div class="card"><div class="card-head"><div><h2>Sales per day by month</h2><p>Ramadan and summer show up here</p></div></div><div class="card-body"><div id="mo"></div></div></div>
      </div>
      <div class="card"><div class="card-head"><div><h2>Seasonal factor per product</h2><p>Daily demand during the event ÷ normal daily demand. 2.0 = sells twice as much. Ramadan and Eid move every year (BR-16).</p></div></div>
        <div class="table-wrap"><table class="table compact"><thead><tr><th>Product</th>${raw(events.map((e) => html`<th class="num">${e}</th>`).join(''))}</tr></thead>
        <tbody>${raw(d.products.slice(0, 20).map((p) => html`<tr><td class="cell-main">${p.name}</td>${raw(events.map((e) => {
          const f = p.factors[e];
          const tone = f >= 1.5 ? 'good' : f <= 0.75 ? 'bad' : '';
          return html`<td class="num">${raw(f ? html`<span class="badge ${tone}">${f.toFixed(2)}×</span>` : '—')}</td>`;
        }).join(''))}</tr>`).join(''))}</tbody></table></div></div></div>`;
    barChart($('#wd'), d.weekday.map((x) => ({ label: x.label, short: x.label.slice(0, 3), value: x.salesPerDay, bills: x.billsPerDay })),
      { label: 'Sales per day', height: 200, sub: { label: 'Bills per day', format: (x) => fmt.num(Math.round(x.bills)) } });
    barChart($('#mo'), d.month.map((x) => ({ label: new Date(`${x.k}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), short: new Date(`${x.k}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short' }), value: x.salesPerDay })),
      { label: 'Sales per day', height: 200 });
  }

  // ---------- stock & tax (FR-REP-10) ----------
  async function stock() {
    const d = await api(`/reports/stock?${q()}`);
    const total = d.byDept.reduce((a, x) => a + x.value, 0);
    const woTotal = d.writeOffs.reduce((a, x) => a + x.value, 0);
    $('#body').innerHTML = html`<div class="card-body"><div class="grid grid-2">
      <div class="card"><div class="card-head"><div><h2>Stock value today</h2><p>${fmt.money(total)} at exact batch cost</p></div></div>
        <div class="table-wrap"><table class="table compact"><thead><tr><th>Department</th><th class="num">Products</th><th class="num">Value</th><th class="num">Low / out</th></tr></thead>
        <tbody>${raw(d.byDept.map((x) => html`<tr><td class="cell-main">${x.name}</td><td class="num">${x.products}</td><td class="num">${fmt.money(x.value)}</td><td class="num">${raw(x.low + x.outOfStock ? html`<span class="badge warn">${x.low} / ${x.outOfStock}</span>` : '—')}</td></tr>`).join(''))}</tbody></table></div></div>
      <div class="stack">
        <div class="card"><div class="card-head"><div><h2>Losses by reason</h2><p>${fmt.money(woTotal)} in this period</p></div></div>
          <div class="card-body flush" style="padding-bottom:12px">${raw(d.writeOffs.map((x) => html`<div class="hbar"><span>${x.reason.replace('_', ' ').toLowerCase().replace(/^\w/, (s) => s.toUpperCase())} <span class="muted small">(${x.n})</span></span>
            <div class="track"><span style="width:${woTotal ? ((Math.max(0, x.value) / woTotal) * 100).toFixed(1) : 0}%;background:var(--bad)"></span></div><strong class="tabular">${fmt.money(x.value)}</strong></div>`).join('') || '<div class="empty">No losses.</div>')}</div></div>
        <div class="card"><div class="card-head"><div><h2>Most wasted products</h2></div></div>
          <div class="card-body flush"><ul class="list">${raw(d.worst.map((x) => html`<li><div class="grow"><div class="title">${x.name}</div></div><strong class="tabular">${fmt.money(x.value)}</strong></li>`).join('') || '<li class="muted">None</li>')}</ul></div></div>
      </div></div></div>`;
  }

  // ---------- cashier shifts (FR-REP-12) ----------
  async function shifts() {
    const d = await api(`/reports/shifts?${q()}`);
    $('#body').innerHTML = html`<div class="card-body stack">
      <div class="card"><div class="card-head"><div><h2>By cashier</h2><p>Shortage = counted cash less than expected (EC-12)</p></div></div>
        <div class="table-wrap"><table class="table compact"><thead><tr><th>Cashier</th><th class="num">Shifts</th><th class="num">Bills</th><th class="num">Sales</th><th class="num">Short (times)</th><th class="num">Total short</th><th class="num">Total over</th></tr></thead>
        <tbody>${raw(d.cashiers.map((c) => html`<tr><td class="cell-main">${c.cashier}</td><td class="num">${c.shifts}</td><td class="num">${fmt.int(c.bills)}</td><td class="num">${fmt.money(c.sales)}</td>
          <td class="num">${raw(c.shortCount ? html`<span class="badge warn">${c.shortCount}</span>` : '0')}</td><td class="num" style="color:${c.short ? 'var(--bad)' : 'inherit'}">${fmt.money(c.short)}</td><td class="num">${fmt.money(c.over)}</td></tr>`).join(''))}</tbody></table></div></div>
      <div class="card"><div class="card-head"><div><h2>Every shift</h2></div>${raw(exportBtn('exp'))}</div>
        <div class="table-wrap" style="max-height:420px"><table class="table compact"><thead><tr><th>Opened</th><th>Cashier</th><th>Counter</th><th class="num">Bills</th><th class="num">Sales</th><th class="num">Expected cash</th><th class="num">Counted</th><th class="num">Difference</th></tr></thead>
        <tbody>${raw(d.rows.map((s) => html`<tr><td>${fmt.dateTime(s.openedAt)}</td><td>${s.cashier}</td><td>${s.counter}</td><td class="num">${s.bills}</td><td class="num">${fmt.money(s.sales)}</td>
          <td class="num">${fmt.money2(s.expected)}</td><td class="num">${s.counted === null ? 'open' : fmt.money2(s.counted)}</td>
          <td class="num">${raw(s.difference === null ? '—' : Number(s.difference) === 0 ? '<span class="muted">0</span>' : html`<span class="badge ${s.difference < 0 ? 'bad' : 'info'}">${s.difference > 0 ? '+' : '−'}${fmt.money2(Math.abs(s.difference))}</span>`)}</td></tr>`).join(''))}</tbody></table></div></div></div>`;
    $('#exp').addEventListener('click', () => csv(`shifts-${r.from}-to-${r.to}.csv`, d.rows, [['Opened', (s) => s.openedAt], ['Cashier', (s) => s.cashier], ['Counter', (s) => s.counter],
      ['Bills', (s) => s.bills], ['Sales', (s) => s.sales], ['Expected', (s) => s.expected], ['Counted', (s) => s.counted], ['Difference', (s) => s.difference]]));
  }

  $('#presets').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (!b) return; [, r.from, r.to] = PRESETS[b.dataset.p]; setTab(tab); });
  $('#from').addEventListener('change', (e) => { r.from = e.target.value; setTab(tab); });
  $('#to').addEventListener('change', (e) => { r.to = e.target.value; setTab(tab); });
  $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
  $('#print').addEventListener('click', () => print());
  setTab(tab);
})();
