/* global GM */
// Staff accounts (FR-USR-03): add, edit, deactivate, reset password. Never delete.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, confirm } = GM;
  const me = await GM.layout.init({ title: 'Staff', crumb: 'Administration' });
  const page = $('#page');
  let users = [];
  let roles = [];
  let filter = { q: '', role: 'all', status: 'active' };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Staff</h1><p>Accounts for everyone who uses the system. Staff are deactivated, never deleted, because past bills point to them.</p></div>
      <div class="page-actions"><button class="btn btn-primary" id="add">${raw(icon('plus'))}Add staff</button></div>
    </div>
    <div class="grid grid-4" id="summary" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="toolbar">
        <div class="grow input-icon">${raw(icon('search'))}<input class="input" id="q" type="search" placeholder="Search name or username…" aria-label="Search staff"></div>
        <div class="chips" id="role-chips" role="group" aria-label="Filter by role"></div>
        <select class="select" id="status" style="width:160px" aria-label="Filter by status">
          <option value="active">Active only</option><option value="inactive">Deactivated</option><option value="all">Everyone</option>
        </select>
      </div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Last login</th><th class="num">Actions (30 days)</th><th class="actions"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody id="rows"><tr><td colspan="6"><div class="skeleton" style="height:120px"></div></td></tr></tbody>
      </table></div>
    </div>`;

  const roleTone = { Admin: 'bad', Manager: 'info', Cashier: 'brand' };

  async function load() {
    const [u, r] = await Promise.all([api('/users'), api('/roles')]);
    users = u;
    roles = r.roles;
    $('#role-chips').innerHTML = [{ id: 'all', name: 'All roles' }, ...roles].map((x) =>
      html`<button class="chip" data-role="${x.id}" aria-pressed="${String(filter.role === String(x.id))}">${x.name}</button>`).join('');
    renderSummary();
    render();
  }

  function renderSummary() {
    const active = users.filter((u) => u.isActive);
    const card = (label, value, iconName) => html`<div class="card kpi"><div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon">${raw(icon(iconName))}</span></div><div class="kpi-value">${value}</div></div>`;
    $('#summary').innerHTML = [
      card('Active staff', active.length, 'users'),
      ...roles.map((r) => card(`${r.name}s`, active.filter((u) => u.roleId === r.id).length, r.name === 'Cashier' ? 'receipt' : 'shield')),
    ].slice(0, 4).join('');
  }

  function render() {
    const q = filter.q.toLowerCase();
    const rows = users.filter((u) =>
      (filter.role === 'all' || String(u.roleId) === filter.role)
      && (filter.status === 'all' || (filter.status === 'active') === u.isActive)
      && (!q || u.fullName.toLowerCase().includes(q) || u.username.includes(q)));
    $('#rows').innerHTML = rows.length ? rows.map((u) => html`
      <tr>
        <td><div class="person"><span class="avatar">${fmt.initials(u.fullName)}</span>
          <div><div class="cell-main">${u.fullName}${raw(u.id === me.id ? ' <span class="badge">You</span>' : '')}</div><div class="cell-sub">@${u.username}</div></div></div></td>
        <td><span class="badge ${roleTone[u.role] || ''}">${u.role}</span></td>
        <td>${raw(u.isActive ? '<span class="badge good"><span class="dot"></span>Active</span>' : '<span class="badge"><span class="dot"></span>Deactivated</span>')}</td>
        <td><div>${fmt.ago(u.lastLoginAt)}</div><div class="cell-sub">${u.lastLoginAt ? fmt.dateTime(u.lastLoginAt) : ''}</div></td>
        <td class="num">${fmt.int(u.actions30d)}</td>
        <td class="actions">
          <button class="btn btn-ghost btn-sm" data-edit="${u.id}">${raw(icon('edit'))}Edit</button>
          <button class="btn btn-ghost btn-sm" data-pw="${u.id}">${raw(icon('key'))}Password</button>
        </td>
      </tr>`).join('')
      : html`<tr><td colspan="6"><div class="empty">${raw(icon('users'))}<strong>No staff found</strong>Try another search or filter.</div></td></tr>`;
  }

  const roleOptions = (selected) => roles.map((r) => html`<option value="${r.id}" ${raw(r.id === selected ? 'selected' : '')}>${r.name}</option>`).join('');

  $('#add').addEventListener('click', async () => {
    const ok = await modal({
      title: 'Add staff member',
      subtitle: 'They can change this password after their first login.',
      submitText: 'Create account',
      body: html`
        <div class="form-grid">
          <div class="field full"><label for="f-name">Full name</label><input class="input" id="f-name" name="fullName" required maxlength="100"></div>
          <div class="field"><label for="f-user">Username</label><input class="input" id="f-user" name="username" required maxlength="40" autocapitalize="none" spellcheck="false"><span class="hint">Letters, numbers, dot, underscore</span></div>
          <div class="field"><label for="f-role">Role</label><select class="select" id="f-role" name="roleId">${raw(roleOptions(3))}</select></div>
          <div class="field full"><label for="f-pw">Temporary password</label><input class="input" id="f-pw" name="password" type="password" autocomplete="new-password" required><span class="hint">At least 8 characters, with a letter and a number</span></div>
        </div>`,
      onSubmit: (f) => api('/users', { method: 'POST', body: {
        fullName: f.fullName.value, username: f.username.value, roleId: Number(f.roleId.value), password: f.password.value } }),
    });
    if (ok) { toast('Staff account created.'); load(); }
  });

  $('#rows').addEventListener('click', async (e) => {
    const editId = e.target.closest('[data-edit]')?.dataset.edit;
    const pwId = e.target.closest('[data-pw]')?.dataset.pw;
    if (editId) editUser(users.find((u) => u.id === Number(editId)));
    if (pwId) resetPassword(users.find((u) => u.id === Number(pwId)));
  });

  async function editUser(u) {
    const self = u.id === me.id;
    const ok = await modal({
      title: `Edit ${u.fullName}`,
      subtitle: `@${u.username}`,
      body: html`
        <div class="field"><label for="e-name">Full name</label><input class="input" id="e-name" name="fullName" value="${u.fullName}" required maxlength="100"></div>
        <div class="field"><label for="e-role">Role</label><select class="select" id="e-role" name="roleId" ${raw(self ? 'disabled' : '')}>${raw(roleOptions(u.roleId))}</select>
          ${raw(self ? '<span class="hint">You cannot change your own role.</span>' : '')}</div>
        <label class="switch"><input type="checkbox" name="isActive" ${raw(u.isActive ? 'checked' : '')} ${raw(self ? 'disabled' : '')}><span class="track"></span>
          <span><strong>Account active</strong><br><span class="hint">A deactivated user cannot log in. Their history stays.</span></span></label>`,
      async onSubmit(f) {
        const isActive = f.isActive.checked;
        if (u.isActive && !isActive) {
          const sure = await confirm('Deactivate account?', `${u.fullName} will be logged out and cannot sign in until reactivated.`, { confirmText: 'Deactivate', danger: true });
          if (!sure) throw new Error('Not saved.');
        }
        return api(`/users/${u.id}`, { method: 'PUT', body: { fullName: f.fullName.value, roleId: Number(f.roleId.value), isActive } });
      },
    });
    if (ok) { toast('Changes saved.'); load(); }
  }

  async function resetPassword(u) {
    const ok = await modal({
      title: 'Reset password',
      subtitle: `Set a new temporary password for ${u.fullName}.`,
      submitText: 'Reset password',
      body: '<div class="field"><label for="r-pw">New password</label><input class="input" id="r-pw" name="password" type="password" autocomplete="new-password" required><span class="hint">At least 8 characters, with a letter and a number</span></div>',
      onSubmit: (f) => api(`/users/${u.id}/password`, { method: 'POST', body: { password: f.password.value } }),
    });
    if (ok) toast('Password reset. Tell the user their new password in person.');
  }

  $('#q').addEventListener('input', (e) => { filter.q = e.target.value.trim(); render(); });
  $('#status').addEventListener('change', (e) => { filter.status = e.target.value; render(); });
  $('#role-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-role]');
    if (!chip) return;
    filter.role = chip.dataset.role;
    $$('.chip', $('#role-chips')).forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    render();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input, textarea, select')) { e.preventDefault(); $('#q').focus(); }
  });

  load().catch((err) => toast(err.message, 'bad'));
})();
