/* global GM */
// Roles & permissions matrix (FR-USR-08). Tick what each role may do, then save.
(async () => {
  const { $, $$, icon, html, raw, api, toast, confirm } = GM;
  await GM.layout.init({ title: 'Roles & permissions', crumb: 'Administration' });
  const page = $('#page');
  let state = null;     // { roles, permissions, adminLocked }
  let draft = {};       // roleId -> Set(codes)

  const AREAS = {
    dashboard: 'General', alerts: 'General', activity: 'Administration', users: 'Administration', permissions: 'Administration',
    settings: 'Administration', products: 'Products & pricing', categories: 'Products & pricing', prices: 'Products & pricing',
    promotions: 'Products & pricing', inventory: 'Inventory', stockcount: 'Inventory', markdowns: 'Inventory',
    suppliers: 'Suppliers & purchasing', purchasing: 'Suppliers & purchasing', grn: 'Suppliers & purchasing',
    supplier_payments: 'Suppliers & purchasing', pos: 'Billing', shifts: 'Billing', customers: 'Customers',
    finance: 'Finance & reports', expenses: 'Finance & reports', reports: 'Finance & reports',
  };
  const AREA_ORDER = ['General', 'Billing', 'Customers', 'Products & pricing', 'Inventory', 'Suppliers & purchasing', 'Finance & reports', 'Administration'];

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Roles & permissions</h1><p>Choose which pages and actions each role may use. The server checks these on every request.</p></div>
    </div>
    <div class="card"><div class="table-wrap" id="matrix"><div class="card-body"><div class="skeleton" style="height:300px"></div></div></div></div>
    <div class="savebar" id="savebar" hidden>
      <span id="changes"></span>
      <div class="row"><button class="btn btn-ghost" id="discard">Discard</button><button class="btn btn-primary" id="save">Save changes</button></div>
    </div>`;

  async function load() {
    state = await api('/roles');
    draft = Object.fromEntries(state.roles.map((r) => [r.id, new Set(r.permissions)]));
    render();
  }

  function changedCount() {
    let n = 0;
    for (const r of state.roles) {
      const before = new Set(r.permissions);
      const after = draft[r.id];
      for (const c of after) if (!before.has(c)) n++;
      for (const c of before) if (!after.has(c)) n++;
    }
    return n;
  }

  function render() {
    const groups = {};
    for (const p of state.permissions) {
      const area = AREAS[p.code.split('.')[0]] || 'Other';
      (groups[area] = groups[area] || []).push(p);
    }
    const order = [...AREA_ORDER, ...Object.keys(groups).filter((a) => !AREA_ORDER.includes(a))].filter((a) => groups[a]);
    $('#matrix').innerHTML = html`
      <table class="table matrix">
        <thead><tr><th>Permission</th>${raw(state.roles.map((r) => html`<th class="role-col">${r.name}<div class="cell-sub" style="text-transform:none;letter-spacing:0;font-weight:500">${r.activeUsers} active</div></th>`).join(''))}</tr></thead>
        <tbody>${raw(order.map((area) => html`
          <tr class="group-row"><td colspan="${state.roles.length + 1}">${area}</td></tr>
          ${raw(groups[area].map((p) => html`<tr>
            <td><div class="cell-main" style="font-weight:500">${p.description}</div><div class="perm-code">${p.code}</div></td>
            ${raw(state.roles.map((r) => {
              const locked = r.name === 'Admin' && state.adminLocked.includes(p.code);
              const on = draft[r.id].has(p.code);
              const changed = on !== r.permissions.includes(p.code);
              return html`<td class="role-col ${changed ? 'changed' : ''}">
                ${raw(locked ? `<span title="The Admin role always keeps this">${icon('lock', 'lock')}</span>`
                  : html`<input type="checkbox" class="check" data-role="${r.id}" data-code="${p.code}" ${raw(on ? 'checked' : '')} aria-label="${r.name}: ${p.description}">`)}
              </td>`;
            }).join(''))}
          </tr>`).join(''))}`).join(''))}
        </tbody>
      </table>`;
    const n = changedCount();
    $('#savebar').hidden = n === 0;
    $('#changes').textContent = `${n} unsaved change${n === 1 ? '' : 's'}`;
  }

  $('#matrix').addEventListener('change', (e) => {
    const box = e.target.closest('input[data-code]');
    if (!box) return;
    const set = draft[box.dataset.role];
    if (box.checked) set.add(box.dataset.code); else set.delete(box.dataset.code);
    const scroll = scrollY;
    render();
    scrollTo(0, scroll);
    $(`input[data-role="${box.dataset.role}"][data-code="${box.dataset.code}"]`).focus();
  });

  $('#discard').addEventListener('click', () => { draft = Object.fromEntries(state.roles.map((r) => [r.id, new Set(r.permissions)])); render(); });

  $('#save').addEventListener('click', async () => {
    const touched = state.roles.filter((r) => {
      const before = [...r.permissions].sort().join();
      return before !== [...draft[r.id]].sort().join();
    });
    const cashierLosesPos = touched.some((r) => r.name === 'Cashier' && !draft[r.id].has('pos.sell'));
    if (cashierLosesPos && !(await confirm('Remove billing from cashiers?', 'Cashiers will no longer be able to bill customers.', { confirmText: 'Save anyway', danger: true }))) return;
    const btn = $('#save');
    btn.classList.add('loading');
    try {
      for (const r of touched) await api(`/roles/${r.id}/permissions`, { method: 'PUT', body: { codes: [...draft[r.id]] } });
      toast(`Permissions saved for ${touched.map((r) => r.name).join(', ')}.`);
      await load();
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      btn.classList.remove('loading');
    }
  });

  addEventListener('beforeunload', (e) => { if (state && changedCount()) { e.preventDefault(); e.returnValue = ''; } });
  load().catch((err) => toast(err.message, 'bad'));
})();
