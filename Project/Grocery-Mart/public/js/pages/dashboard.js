/* global GM */
(async () => {
  const { $, icon, html, raw, api, fmt, delta, barChart, toast } = GM;
  const me = await GM.layout.init({ title: 'Dashboard', crumb: 'Overview' });
  const root = $('#dash');
  let data = null;

  const hour = new Date().getHours();
  $('#greeting').textContent = `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, ${me.fullName.split(' ')[0]}`;
  $('#refresh').innerHTML = `${icon('refresh')}Refresh`;
  $('#refresh').addEventListener('click', () => load(true));

  const kpi = ({ label, value, sub, iconName }) => html`
    <div class="card kpi">
      <div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(iconName))}</span></div>
      <div class="kpi-value">${value}</div>
      <div class="kpi-sub">${raw(sub)}</div>
    </div>`;

  const SEVERITY = { CRITICAL: ['bad', 'xCircle'], WARNING: ['warn', 'alert'], INFO: ['info', 'alertCircle'] };
  const ALERT_LABEL = {
    LOW_STOCK: 'Low stock', OUT_OF_STOCK: 'Out of stock', NEAR_EXPIRY: 'Near expiry', EXPIRED: 'Expired',
    SUPPLIER_DUE: 'Supplier due', COUNT_DIFF: 'Count difference', CASH_SHORT: 'Cash difference', SUSPICIOUS: 'Review',
  };

  function renderManager(d) {
    const mtd = d.monthToDate || {};
    const margin = mtd.net ? (mtd.profit / mtd.net) * 100 : 0;
    const s = d.stock;
    const trendData = d.trend.map((t, i) => ({
      label: fmt.date(t.day), short: fmt.dayShort(t.day), value: t.sales, bills: t.bills, muted: i === d.trend.length - 1,
    }));

    root.innerHTML = html`
      <div class="grid grid-4">
        ${raw(kpi({ label: "Today's sales", iconName: 'cash', value: fmt.money(d.today.sales),
          sub: d.today.bills ? `${delta(d.today.sales, d.yesterday.sales)} vs yesterday (${fmt.money(d.yesterday.sales)})`
                             : html`No bills yet today · yesterday ${fmt.money(d.yesterday.sales)}` }))}
        ${raw(kpi({ label: 'Bills today', iconName: 'receipt', value: fmt.int(d.today.bills),
          sub: d.today.bills ? html`Average bill ${fmt.money(d.today.avgBill)}` : html`Yesterday ${fmt.int(d.yesterday.bills)} bills` }))}
        ${raw(kpi({ label: 'Last 7 days', iconName: 'trend', value: fmt.compactMoney(d.last7.sales),
          sub: `${delta(d.last7.sales, d.prev7.sales)} vs the 7 days before` }))}
        ${raw(kpi({ label: 'Gross profit this month', iconName: 'sparkles', value: fmt.compactMoney(mtd.profit),
          sub: `${delta(mtd.profit || 0, mtd.prevProfit || 0)} · margin ${fmt.pct(margin)}` }))}
      </div>

      <div class="grid grid-3">
        <div class="card span-2">
          <div class="card-head"><div><h2>Sales, last 14 days</h2><p>Net sales per day. Hover a bar for details; today is shown lighter.</p></div></div>
          <div class="card-body"><div id="trend"></div></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>Needs attention</h2><p>Live from the database views</p></div></div>
          <ul class="list" style="margin-top:8px">
            ${raw(attention('box', s.out ? 'bad' : 'good', 'Out of stock', s.out, 'products with no sellable stock'))}
            ${raw(attention('box', s.low ? 'warn' : 'good', 'Low stock', s.low, 'at or below reorder level'))}
            ${raw(attention('clock', s.nearExpiry ? 'warn' : 'good', 'Near expiry', s.nearExpiry, 'batches expiring within 7 days'))}
            ${raw(attention('xCircle', s.expired ? 'bad' : 'good', 'Expired', s.expired, 'batches to write off'))}
            ${raw(attention('checkCircle', d.approvals ? 'info' : 'good', 'Pending approvals', d.approvals, 'markdowns and stock counts'))}
            ${raw(attention('truck', d.suppliers.overdue > 0 ? 'bad' : 'good', 'Supplier payments overdue', fmt.money(d.suppliers.overdue), `${fmt.money(d.suppliers.owed)} owed in total`))}
          </ul>
        </div>
      </div>

      <div class="grid grid-3">
        <div class="card">
          <div class="card-head"><div><h2>Low stock</h2><p>Lowest compared with reorder level</p></div><span class="badge ${s.low + s.out ? 'warn' : 'good'}">${s.low + s.out}</span></div>
          <div class="card-body flush">${raw(lowStockList(d.lowStock))}</div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>Expiring soon</h2><p>Sell first or mark down</p></div><span class="badge ${s.nearExpiry ? 'warn' : 'good'}">${s.nearExpiry}</span></div>
          <div class="card-body flush">${raw(expiryList(d.nearExpiry))}</div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>Top products</h2><p>Revenue, last 7 days</p></div></div>
          <div class="card-body flush">${raw(topList(d.topProducts))}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h2>Open alerts</h2><p>Flags mean "review this", not proof of a problem</p></div><span class="badge ${d.openAlerts ? 'warn' : 'good'}">${fmt.int(d.openAlerts)} open</span></div>
        <div class="card-body flush">${raw(alertList(d.alerts))}</div>
      </div>`;

    barChart($('#trend'), trendData, { label: 'Net sales', sub: { label: 'Bills', format: (x) => fmt.int(x.bills) } });
  }

  function attention(iconName, tone, title, value, meta) {
    return html`<li><span class="status-icon ${tone}">${raw(icon(iconName))}</span>
      <div class="grow"><div class="title">${title}</div><div class="meta">${meta}</div></div>
      <strong class="tabular">${typeof value === 'number' ? fmt.int(value) : value}</strong></li>`;
  }

  const empty = (title, text) => html`<div class="empty">${raw(icon('inbox'))}<strong>${title}</strong>${text}</div>`;

  function lowStockList(rows) {
    if (!rows.length) return empty('All stocked up', 'No product is below its reorder level.');
    return html`<ul class="list">${raw(rows.map((r) => {
      const pct = r.reorder ? Math.min(100, (r.qty / r.reorder) * 100) : 0;
      return html`<li><div class="grow">
          <div class="row between"><span class="title">${r.name}</span>
            <span class="badge ${r.status === 'OUT' ? 'bad' : 'warn'}"><span class="dot"></span>${r.status === 'OUT' ? 'Out' : 'Low'}</span></div>
          <div class="meta" style="margin:4px 0 6px">${fmt.qty(r.qty, r.unit)} left · reorder at ${fmt.qty(r.reorder, r.unit)}</div>
          <div class="bar ${r.status === 'OUT' ? 'bad' : 'warn'}"><span style="width:${pct.toFixed(0)}%"></span></div>
        </div></li>`;
    }).join(''))}</ul>`;
  }

  function expiryList(rows) {
    if (!rows.length) return empty('Nothing expiring', 'No batch expires in the next 7 days.');
    return html`<ul class="list">${raw(rows.map((r) => html`<li>
        <span class="status-icon ${r.daysLeft <= 3 ? 'bad' : 'warn'}">${raw(icon('clock'))}</span>
        <div class="grow"><div class="title">${r.name}</div><div class="meta">Batch #${r.batchId} · ${fmt.qty(r.qty, r.unit)}</div></div>
        <span class="badge ${r.daysLeft <= 3 ? 'bad' : 'warn'}">${r.daysLeft === 0 ? 'Today' : r.daysLeft === 1 ? '1 day' : `${r.daysLeft} days`}</span>
      </li>`).join(''))}</ul>`;
  }

  function topList(rows) {
    if (!rows.length) return empty('No sales yet', 'Top products appear after the first bills.');
    const max = Math.max(...rows.map((r) => r.revenue));
    return html`<ul class="list">${raw(rows.map((r, i) => html`<li>
        <span class="avatar" style="width:28px;height:28px;font-size:12px">${i + 1}</span>
        <div class="grow"><div class="row between"><span class="title">${r.name}</span><strong class="tabular">${fmt.compactMoney(r.revenue)}</strong></div>
          <div class="bar" style="margin-top:6px"><span style="width:${((r.revenue / max) * 100).toFixed(0)}%"></span></div></div>
      </li>`).join(''))}</ul>`;
  }

  function alertList(rows) {
    if (!rows.length) return empty('No open alerts', 'Everything has been reviewed.');
    return html`<ul class="list">${raw(rows.map((a) => {
      const [tone, ic] = SEVERITY[a.severity] || SEVERITY.INFO;
      return html`<li><span class="status-icon ${tone}">${raw(icon(ic))}</span>
        <div class="grow"><div class="title">${a.message}</div><div class="meta">${a.user ? `${a.user} · ` : ''}${fmt.dateTime(a.time)}</div></div>
        <span class="badge ${tone}">${ALERT_LABEL[a.type] || a.type}</span></li>`;
    }).join(''))}</ul>`;
  }

  function renderCashier(d) {
    const sh = d.shift;
    root.innerHTML = html`
      <div class="grid grid-3">
        ${raw(kpi({ label: 'My sales today', iconName: 'cash', value: fmt.money(d.today.sales),
          sub: `${delta(d.today.sales, d.yesterday.sales)} vs yesterday` }))}
        ${raw(kpi({ label: 'My bills today', iconName: 'receipt', value: fmt.int(d.today.bills),
          sub: d.today.bills ? html`Average ${fmt.money(d.today.avgBill)}` : 'No bills yet today' }))}
        ${raw(kpi({ label: 'My shift', iconName: 'clock', value: sh ? sh.counter : 'Not open',
          sub: sh ? html`Since ${fmt.dateTime(sh.openedAt)} · cash in drawer ${fmt.money(sh.expectedCash)}` : 'Open a shift at the billing counter' }))}
      </div>
      <div class="grid grid-3">
        <div class="card span-2">
          <div class="card-head"><div><h2>My sales, last 14 days</h2><p>Bills you completed</p></div></div>
          <div class="card-body"><div id="trend"></div></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>My recent bills</h2></div></div>
          <div class="card-body flush">${raw(d.recentBills.length ? html`<ul class="list">${raw(d.recentBills.map((b) => html`<li>
              <span class="status-icon good">${raw(icon('receipt'))}</span>
              <div class="grow"><div class="title mono">${b.billNo}</div><div class="meta">${fmt.dateTime(b.time)} · ${b.items} items</div></div>
              <strong class="tabular">${fmt.money(b.total)}</strong></li>`).join(''))}</ul>` : empty('No bills yet', 'Your bills will show here.'))}</div>
        </div>
      </div>`;
    barChart($('#trend'), d.trend.map((t, i) => ({ label: fmt.date(t.day), short: fmt.dayShort(t.day), value: t.sales, bills: t.bills, muted: i === d.trend.length - 1 })),
      { label: 'My sales', sub: { label: 'Bills', format: (x) => fmt.int(x.bills) } });
  }

  async function load(manual) {
    const btn = $('#refresh');
    btn.classList.add('loading');
    try {
      data = await api('/dashboard');
      $('#subtitle').textContent = data.scope === 'mart'
        ? `Here is how the mart is doing · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`
        : 'Your counter at a glance';
      (data.scope === 'mart' ? renderManager : renderCashier)(data);
      if (manual) toast('Dashboard updated.');
    } catch (err) {
      root.innerHTML = html`<div class="card"><div class="empty">${raw(icon('alert'))}<strong>Could not load the dashboard</strong>${err.message}</div></div>`;
    } finally {
      btn.classList.remove('loading');
    }
  }

  // redraw the chart on resize / theme change
  let resizeTimer;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => data && load(false), 250); });
  await load(false);
})();
