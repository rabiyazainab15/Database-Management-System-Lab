/* global GM */
// Physical stock counts (FR-INV-05): start a count -> type what is on the shelf -> a manager posts it.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, confirm } = GM;
  const me = await GM.layout.init({ title: 'Stock counts', crumb: 'Inventory' });
  const isManager = ['Admin', 'Manager'].includes(me.role);
  const page = $('#page');
  const id = Number(new URLSearchParams(location.search).get('id')) || null;
  const big = (unit) => (unit === 'g' ? { label: 'kg', f: 1000 } : unit === 'ml' ? { label: 'L', f: 1000 } : { label: 'pc', f: 1 });
  const STATUS = { DRAFT: ['warn', 'Draft'], POSTED: ['good', 'Posted'], REJECTED: ['', 'Rejected'] };

  if (id) return showCount(id);

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Stock counts</h1><p>Count what is really on the shelf. Differences become adjustments only after a manager posts the count, and big ones raise an alert.</p></div>
      <div class="page-actions"><button class="btn btn-primary" id="new">${raw(icon('plus'))}Start a count</button></div>
    </div>
    <div class="card"><div class="table-wrap"><table class="table">
      <thead><tr><th>Count</th><th>Started</th><th>Counted by</th><th class="num">Batches</th><th class="num">Differences</th><th class="num">Value of difference</th><th>Status</th><th></th></tr></thead>
      <tbody id="rows"><tr><td colspan="8"><div class="skeleton" style="height:160px"></div></td></tr></tbody></table></div></div>`;

  let rows = [];
  try { rows = await api('/stock-counts'); } catch (err) { toast(err.message, 'bad'); }
  $('#rows').innerHTML = rows.length ? rows.map((c) => {
    const [tone, text] = STATUS[c.status];
    return html`<tr class="clickable" data-id="${c.id}">
      <td class="cell-main mono">SC-${c.id}</td><td>${fmt.dateTime(c.countedAt)}</td><td>${c.countedBy}</td>
      <td class="num">${c.lineCount}</td><td class="num">${c.differences}</td>
      <td class="num cell-main" style="color:${c.diffValue < 0 ? 'var(--bad)' : c.diffValue > 0 ? 'var(--good)' : 'inherit'}">${c.diffValue ? `${c.diffValue < 0 ? '−' : '+'}${fmt.money(Math.abs(c.diffValue))}` : '—'}</td>
      <td><span class="badge ${tone}">${text}</span>${raw(c.approvedBy ? html` <span class="cell-sub">by ${c.approvedBy}</span>` : '')}</td>
      <td class="actions">${raw(icon('chevronRight', 'muted'))}</td></tr>`;
  }).join('') : html`<tr><td colspan="8"><div class="empty">${raw(icon('check'))}<strong>No counts yet</strong>Start one to check the shelves.</div></td></tr>`;
  $('#rows').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.href = `?id=${tr.dataset.id}`; });

  $('#new').addEventListener('click', async () => {
    const cats = await api('/categories');
    const res = await modal({
      title: 'Start a stock count', subtitle: 'The system quantity of every batch is copied now. Then you type what you find.', submitText: 'Start count',
      body: html`<div class="field"><label for="sc-cat">What to count</label><select class="select" id="sc-cat" name="categoryId">
        <option value="">Everything in stock</option>
        ${raw(cats.filter((c) => c.isActive && c.totalProducts).map((c) => html`<option value="${c.id}">${'   '.repeat(c.depth - 1)}${c.name} (${c.totalProducts} products)</option>`).join(''))}
      </select><span class="hint">Tip: count one shelf or category at a time.</span></div>`,
      onSubmit: (f) => api('/stock-counts', { method: 'POST', body: { categoryId: f.categoryId.value || null } }),
    });
    if (res) location.href = `?id=${res.id}`;
  });

  async function showCount(countId) {
    const c = await api(`/stock-counts/${countId}`);
    const draft = c.status === 'DRAFT';
    const [tone, text] = STATUS[c.status];
    $('.crumbs strong').textContent = `Count SC-${c.id}`;
    page.innerHTML = html`
      <div class="page-head">
        <div><h1>Stock count SC-${c.id} <span class="badge ${tone}" style="vertical-align:middle">${text}</span></h1>
          <p>Started ${fmt.dateTime(c.countedAt)} by ${c.countedBy}${c.approvedBy ? ` · ${c.status.toLowerCase()} by ${c.approvedBy} ${fmt.dateTime(c.approvedAt)}` : ''}</p></div>
        <div class="page-actions">
          <a class="btn" href="/stock-counts.html">${raw(icon('chevronLeft'))}All counts</a>
          ${raw(draft ? html`<button class="btn" id="save">Save draft</button>` : '')}
          ${raw(draft && isManager ? html`<button class="btn" id="reject">Reject</button><button class="btn btn-primary" id="post">${raw(icon('check'))}Post count</button>` : '')}
        </div>
      </div>
      <div class="grid grid-4" id="totals" style="margin-bottom:16px"></div>
      <div class="card">
        <div class="toolbar"><div class="grow input-icon">${raw(icon('search'))}<input class="input" id="q" type="search" placeholder="Find product…" aria-label="Find product"></div>
          ${raw(draft ? '<span class="muted small">Type the quantity you find. Tab moves to the next line.</span>' : '')}</div>
        <div class="table-wrap"><table class="table compact">
          <thead><tr><th>Product</th><th>Batch</th><th>Expiry</th><th class="num">System</th><th class="num" style="width:170px">Counted</th><th class="num">Difference</th><th class="num">Value</th></tr></thead>
          <tbody id="lines">${raw(c.lines.map((l, i) => {
            const u = big(l.unit);
            return html`<tr data-i="${i}" data-q="${(l.name + ' ' + l.code).toLowerCase()}">
              <td><div class="cell-main">${l.name}</div><div class="cell-sub"><span class="mono">${l.code}</span>${l.location ? ` · ${l.location}` : ''}</div></td>
              <td class="mono">B-${l.batchId}</td><td>${l.expiry ? fmt.date(l.expiry) : '—'}</td>
              <td class="num">${fmt.num(l.systemQty / u.f)} ${u.label}</td>
              <td class="num">${raw(draft
                ? html`<div class="input-group"><input class="input num" data-batch="${l.batchId}" type="number" min="0" step="any" value="${l.countedQty / u.f}" aria-label="Counted ${l.name}" style="text-align:right;height:34px"><span class="addon">${u.label}</span></div>`
                : html`${fmt.num(l.countedQty / u.f)} ${u.label}`)}</td>
              <td class="num cell-main diff"></td><td class="num val"></td></tr>`;
          }).join(''))}</tbody></table></div>
      </div>`;

    const recalc = () => {
      let diffs = 0, minus = 0, plus = 0, big1 = 0;
      $$('#lines tr').forEach((tr) => {
        const l = c.lines[Number(tr.dataset.i)];
        const u = big(l.unit);
        const inp = $('input', tr);
        const counted = inp ? (Number(inp.value) || 0) * u.f : l.countedQty;
        const d = Math.round((counted - l.systemQty) * 1000) / 1000;
        const v = d * l.cost;
        $('.diff', tr).innerHTML = d === 0 ? '<span class="muted">—</span>' : html`<span style="color:${d < 0 ? 'var(--bad)' : 'var(--good)'}">${d > 0 ? '+' : '−'}${fmt.num(Math.abs(d) / u.f)} ${u.label}</span>`;
        $('.val', tr).innerHTML = d === 0 ? '' : html`${raw(Math.abs(v) >= c.alertValue ? `<span class="badge warn" title="Raises an alert">${icon('alert')}</span> ` : '')}${v < 0 ? '−' : '+'}${fmt.money(Math.abs(v))}`;
        if (d !== 0) diffs++;
        if (v < 0) minus += -v; else plus += v;
        if (Math.abs(v) >= c.alertValue) big1++;
      });
      const card = (label, value, sub) => html`<div class="card kpi"><span class="kpi-label">${label}</span><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`;
      $('#totals').innerHTML = [
        card('Batches in this count', fmt.int(c.lines.length), 'One line per batch'),
        card('Lines with a difference', fmt.int(diffs), diffs ? 'Check these again before posting' : 'Everything matches'),
        card('Missing (value)', fmt.money(minus), 'Counted less than the system'),
        card('Big differences', fmt.int(big1), `Each over ${fmt.money(c.alertValue)} raises an alert`),
      ].join('');
    };
    recalc();
    $('#lines').addEventListener('input', recalc);
    $('#q').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); $$('#lines tr').forEach((tr) => { tr.hidden = q && !tr.dataset.q.includes(q); }); });

    const collect = () => $$('#lines input[data-batch]').map((inp) => {
      const l = c.lines.find((x) => x.batchId === Number(inp.dataset.batch));
      return { batchId: l.batchId, countedQty: (Number(inp.value) || 0) * big(l.unit).f };
    });
    const save = () => api(`/stock-counts/${c.id}/lines`, { method: 'PUT', body: { lines: collect() } });
    if (draft) {
      $('#save').addEventListener('click', async () => { try { await save(); toast('Draft saved.'); } catch (err) { toast(err.message, 'bad'); } });
      if (isManager) {
        $('#post').addEventListener('click', async () => {
          if (!(await confirm('Post this count?', 'Every difference becomes a stock adjustment. This cannot be undone.', { confirmText: 'Post count' }))) return;
          try { await save(); await api(`/stock-counts/${c.id}/post`, { method: 'POST' }); toast('Count posted. Stock adjusted.'); showCount(c.id); } catch (err) { toast(err.message, 'bad'); }
        });
        $('#reject').addEventListener('click', async () => {
          if (!(await confirm('Reject this count?', 'Nothing will change in stock.', { confirmText: 'Reject', danger: true }))) return;
          try { await api(`/stock-counts/${c.id}/reject`, { method: 'POST' }); toast('Count rejected.'); showCount(c.id); } catch (err) { toast(err.message, 'bad'); }
        });
      }
    }
  }
})();
