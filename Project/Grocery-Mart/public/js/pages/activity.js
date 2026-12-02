/* global GM */
// Activity log (FR-USR-07): filter by user, action and date.
(async () => {
  const { $, icon, html, raw, api, fmt, toast } = GM;
  await GM.layout.init({ title: 'Activity log', crumb: 'Administration' });
  const page = $('#page');
  const params = new URLSearchParams(location.search);
  const f = {
    userId: params.get('userId') || '', action: params.get('action') || '',
    from: params.get('from') || '', to: params.get('to') || '', page: Number(params.get('page')) || 1,
  };

  const TONE = {
    LOGIN: 'good', LOGOUT: '', LOGIN_FAILED: 'bad', SALE: 'brand', REFUND: 'warn', GRN_RECEIVED: 'info', PO_CREATED: 'info',
    PRICE_CHANGE: 'warn', SHIFT_CLOSE: '', STOCK_COUNT_POSTED: 'info', USER_CREATED: 'info', USER_UPDATED: 'info',
    USER_DEACTIVATED: 'bad', USER_REACTIVATED: 'good', PERMISSIONS_CHANGED: 'warn', SETTINGS_CHANGED: 'warn',
    PASSWORD_RESET: 'warn', PASSWORD_CHANGED: '',
  };
  const label = (a) => a.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Activity log</h1><p>Logins, sales, refunds, price and stock changes, and every admin change: who, what and when.</p></div>
      <div class="page-actions"><button class="btn" id="today">${raw(icon('calendar'))}Today</button></div>
    </div>
    <div class="card">
      <div class="toolbar">
        <select class="select" id="f-user" style="width:200px" aria-label="User"><option value="">All users</option></select>
        <select class="select" id="f-action" style="width:220px" aria-label="Action"><option value="">All actions</option></select>
        <div class="row"><input class="input" type="date" id="f-from" aria-label="From date" style="width:160px"><span class="muted">to</span><input class="input" type="date" id="f-to" aria-label="To date" style="width:160px"></div>
        <button class="btn btn-ghost" id="clear">Clear filters</button>
        <span class="grow"></span>
        <span class="muted small" id="count"></span>
      </div>
      <div class="table-wrap"><table class="table compact">
        <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Details</th><th>IP</th></tr></thead>
        <tbody id="rows"></tbody>
      </table></div>
      <div class="card-foot"><span class="muted small" id="range"></span><div class="pager">
        <button class="btn btn-sm" id="prev" aria-label="Previous page">${raw(icon('chevronLeft'))}</button>
        <span class="small" id="pageno"></span>
        <button class="btn btn-sm" id="next" aria-label="Next page">${raw(icon('chevronRight'))}</button>
      </div></div>
    </div>`;

  const filters = await api('/activity/filters');
  $('#f-user').insertAdjacentHTML('beforeend', filters.users.map((u) => html`<option value="${u.id}">${u.name}</option>`).join(''));
  $('#f-action').insertAdjacentHTML('beforeend', filters.actions.map((a) => html`<option value="${a.action}">${label(a.action)} (${fmt.int(a.n)})</option>`).join(''));
  $('#f-user').value = f.userId; $('#f-action').value = f.action; $('#f-from').value = f.from; $('#f-to').value = f.to;

  function details(r) {
    let d = r.details;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch { /* keep text */ } }
    const parts = [];
    if (r.entity) parts.push(html`<span>${r.entity} <b>#${r.entityId ?? ''}</b></span>`);
    if (d && typeof d === 'object') {
      for (const [k, v] of Object.entries(d).slice(0, 4)) {
        const val = Array.isArray(v) && v.length === 2 && !k.match(/added|removed/) ? `${v[0]} → ${v[1]}` : Array.isArray(v) ? (v.join(', ') || '—') : v;
        parts.push(html`<span>${k}: <b>${typeof val === 'number' ? fmt.num(val) : val}</b></span>`);
      }
    }
    return parts.length ? `<div class="kv">${parts.join('')}</div>` : '<span class="muted">—</span>';
  }

  async function load() {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
    $('#rows').innerHTML = '<tr><td colspan="5"><div class="skeleton" style="height:200px"></div></td></tr>';
    try {
      const res = await api(`/activity?${qs}&limit=25`);
      const pages = Math.max(1, Math.ceil(res.total / res.limit));
      $('#count').textContent = `${fmt.int(res.total)} entries`;
      $('#range').textContent = res.total ? `Showing ${(res.page - 1) * res.limit + 1}–${Math.min(res.page * res.limit, res.total)} of ${fmt.int(res.total)}` : '';
      $('#pageno').textContent = `Page ${res.page} of ${fmt.int(pages)}`;
      $('#prev').disabled = res.page <= 1;
      $('#next').disabled = res.page >= pages;
      $('#rows').innerHTML = res.rows.length ? res.rows.map((r) => html`<tr>
          <td><div>${fmt.dateTime(r.time)}</div><div class="cell-sub">${fmt.ago(r.time)}</div></td>
          <td>${raw(r.user ? html`<div class="cell-main">${r.user}</div><div class="cell-sub">${r.role}</div>` : '<span class="muted">Unknown</span>')}</td>
          <td><span class="badge ${TONE[r.action] ?? ''}">${label(r.action)}</span></td>
          <td>${raw(details(r))}</td>
          <td class="mono muted">${r.ip || '—'}</td></tr>`).join('')
        : html`<tr><td colspan="5"><div class="empty">${raw(icon('activity'))}<strong>No activity found</strong>Change the filters to see more.</div></td></tr>`;
    } catch (err) {
      toast(err.message, 'bad');
    }
  }

  const on = (id, key) => $(id).addEventListener('change', (e) => { f[key] = e.target.value; f.page = 1; load(); });
  on('#f-user', 'userId'); on('#f-action', 'action'); on('#f-from', 'from'); on('#f-to', 'to');
  $('#clear').addEventListener('click', () => {
    Object.assign(f, { userId: '', action: '', from: '', to: '', page: 1 });
    ['#f-user', '#f-action', '#f-from', '#f-to'].forEach((s) => { $(s).value = ''; });
    load();
  });
  $('#today').addEventListener('click', () => {
    const t = new Date();
    const d = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    f.from = d; f.to = d; f.page = 1; $('#f-from').value = d; $('#f-to').value = d; load();
  });
  $('#prev').addEventListener('click', () => { f.page--; load(); });
  $('#next').addEventListener('click', () => { f.page++; load(); });
  load();
})();
