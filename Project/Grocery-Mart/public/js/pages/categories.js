/* global GM */
// Departments > categories > sub-categories (FR-PRD-01) and tax classes (FR-PRC-02).
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, confirm } = GM;
  await GM.layout.init({ title: 'Categories & tax', crumb: 'Catalog' });
  const canTax = GM.layout.can('prices.edit');
  const page = $('#page');
  let cats = [];
  let taxes = [];

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Categories & tax</h1><p>How products are grouped, which groups can be returned, and the tax each product pays.</p></div>
      <div class="page-actions"><button class="btn btn-primary" id="add-dept">${raw(icon('plus'))}New department</button></div>
    </div>
    <div class="grid grid-3">
      <div class="card span-2">
        <div class="card-head"><div><h2>Departments and categories</h2><p>A category with products cannot be deleted, only deactivated (EC-09).</p></div></div>
        <div class="card-body flush"><div class="table-wrap"><table class="table compact">
          <thead><tr><th>Name</th><th class="num">Products</th><th>Returns</th><th>Status</th><th class="actions"></th></tr></thead>
          <tbody id="tree"></tbody></table></div></div>
      </div>
      <div class="card" style="align-self:start">
        <div class="card-head"><div><h2>Tax classes</h2><p>Prices include tax. Old bills keep their old rate.</p></div>
          ${raw(canTax ? html`<button class="btn btn-sm" id="add-tax">${raw(icon('plus'))}Add</button>` : '')}</div>
        <div class="card-body flush"><ul class="list" id="taxes"></ul></div>
      </div>
    </div>`;

  async function load() {
    [cats, taxes] = await Promise.all([api('/categories'), api('/tax-classes')]);
    $('#tree').innerHTML = cats.map((c) => html`
      <tr class="tree-row ${c.depth === 1 ? 'dept' : ''} ${c.isActive ? '' : 'inactive'}" style="--depth:${c.depth - 1}">
        <td><span class="tree-name">${raw(c.depth > 1 ? icon('chevronRight', 'twig') : icon('layers', 'twig'))}
          <span class="cell-main">${c.name}</span></span></td>
        <td class="num">${c.totalProducts}${raw(c.totalProducts !== c.directProducts ? html` <span class="cell-sub">(${c.directProducts} here)</span>` : '')}</td>
        <td>${raw(c.returnable ? '<span class="badge good">Returnable</span>' : '<span class="badge warn">Non-returnable</span>')}</td>
        <td>${raw(c.isActive ? '<span class="badge good"><span class="dot"></span>Active</span>' : '<span class="badge"><span class="dot"></span>Inactive</span>')}</td>
        <td class="actions">
          ${raw(c.depth < 3 ? html`<button class="btn btn-ghost btn-sm" data-add="${c.id}" title="Add a sub-category">${raw(icon('plus'))}Sub</button>` : '')}
          <button class="btn btn-ghost btn-sm" data-edit="${c.id}">${raw(icon('edit'))}Edit</button>
          ${raw(c.totalProducts === 0 && !cats.some((x) => x.parentId === c.id) ? html`<button class="btn btn-ghost btn-sm btn-danger" data-del="${c.id}" aria-label="Delete ${c.name}">${raw(icon('x'))}</button>` : '')}
        </td></tr>`).join('');
    $('#taxes').innerHTML = taxes.map((t) => html`<li>
      <span class="status-icon ${t.rate > 0 ? 'info' : 'good'}">${raw(icon('receipt'))}</span>
      <div class="grow"><div class="title">${t.name}</div><div class="meta">${t.products} products</div></div>
      <strong class="tabular">${fmt.num(t.rate)}%</strong>
      ${raw(canTax ? html`<button class="btn btn-ghost btn-sm btn-icon" data-tax="${t.id}" aria-label="Edit ${t.name}">${raw(icon('edit'))}</button>` : '')}</li>`).join('');
  }

  const parentOptions = (sel, selfId) => html`<option value="">— None (top-level department) —</option>${raw(cats
    .filter((c) => c.depth < 3 && c.id !== selfId && !(selfId && isInside(c.id, selfId)))
    .map((c) => html`<option value="${c.id}" ${raw(c.id === sel ? 'selected' : '')}>${'   '.repeat(c.depth - 1)}${c.name}</option>`).join(''))}`;
  function isInside(id, ancestor) {
    let c = cats.find((x) => x.id === id);
    while (c) { if (c.parentId === ancestor) return true; c = cats.find((x) => x.id === c.parentId); }
    return false;
  }
  const catBody = (c, parentId, isEdit) => html`
    <div class="field"><label for="c-name">Name</label><input class="input" id="c-name" name="name" value="${c.name || ''}" required maxlength="80"></div>
    <div class="field"><label for="c-parent">Inside</label><select class="select" id="c-parent" name="parentId">${raw(parentOptions(parentId, c.id))}</select></div>
    <label class="switch"><input type="checkbox" name="isReturnable" ${raw(c.isReturnable === false ? '' : 'checked')}><span class="track"></span>
      <span><strong>Customers may return items</strong><br><span class="hint">Turn off for frozen food, fresh meat (FR-RET-04). Sub-categories follow.</span></span></label>
    ${raw(isEdit ? html`<label class="switch"><input type="checkbox" name="isActive" ${raw(c.isActive ? 'checked' : '')}><span class="track"></span>
      <span><strong>Active</strong><br><span class="hint">Inactive categories are hidden when adding products</span></span></label>` : '')}`;

  async function addCategory(parentId = null) {
    const ok = await modal({ title: parentId ? 'New sub-category' : 'New department', body: catBody({}, parentId, false), submitText: 'Create',
      onSubmit: (f) => api('/categories', { method: 'POST', body: { name: f.name.value, parentId: f.parentId.value || null, isReturnable: f.isReturnable.checked } }) });
    if (ok) { toast('Category created.'); load(); }
  }

  $('#add-dept').addEventListener('click', () => addCategory(null));
  $('#tree').addEventListener('click', async (e) => {
    const add = e.target.closest('[data-add]')?.dataset.add;
    const edit = e.target.closest('[data-edit]')?.dataset.edit;
    const del = e.target.closest('[data-del]')?.dataset.del;
    if (add) addCategory(Number(add));
    if (edit) {
      const c = cats.find((x) => x.id === Number(edit));
      const ok = await modal({ title: `Edit ${c.name}`, subtitle: c.path, body: catBody(c, c.parentId, true),
        onSubmit: (f) => api(`/categories/${c.id}`, { method: 'PUT', body: {
          name: f.name.value, parentId: f.parentId.value || null, isReturnable: f.isReturnable.checked, isActive: f.isActive.checked } }) });
      if (ok) { toast('Category saved.'); load(); }
    }
    if (del) {
      const c = cats.find((x) => x.id === Number(del));
      if (!(await confirm('Delete category?', `"${c.path}" has no products and will be removed.`, { confirmText: 'Delete', danger: true }))) return;
      try { await api(`/categories/${c.id}`, { method: 'DELETE' }); toast('Category deleted.'); load(); } catch (err) { toast(err.message, 'bad'); }
    }
  });

  const taxBody = (t = {}) => html`<div class="form-grid">
    <div class="field"><label for="t-name">Name</label><input class="input" id="t-name" name="name" value="${t.name || ''}" required></div>
    <div class="field"><label for="t-rate">Rate</label><div class="input-group"><input class="input" id="t-rate" name="rate" type="number" min="0" max="100" step="0.01" value="${t.rate ?? ''}" required><span class="addon">%</span></div></div></div>
    ${raw(t.id ? html`<p class="hint muted small">${t.products} products use this rate. New bills use the new rate; old bills keep theirs (BR-05).</p>` : '')}`;
  if (canTax) {
    $('#add-tax').addEventListener('click', async () => {
      const ok = await modal({ title: 'New tax class', body: taxBody(), submitText: 'Create',
        onSubmit: (f) => api('/tax-classes', { method: 'POST', body: { name: f.name.value, rate: f.rate.value } }) });
      if (ok) { toast('Tax class created.'); load(); }
    });
    $('#taxes').addEventListener('click', async (e) => {
      const id = e.target.closest('[data-tax]')?.dataset.tax;
      if (!id) return;
      const t = taxes.find((x) => x.id === Number(id));
      const ok = await modal({ title: `Edit ${t.name}`, body: taxBody(t),
        onSubmit: (f) => api(`/tax-classes/${t.id}`, { method: 'PUT', body: { name: f.name.value, rate: f.rate.value } }) });
      if (ok) { toast('Tax class saved.'); load(); }
    });
  }

  load().catch((err) => toast(err.message, 'bad'));
})();
