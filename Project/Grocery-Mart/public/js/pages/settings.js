/* global GM */
// System settings: grouped, validated, saved together with a sticky save bar.
(async () => {
  const { $, $$, icon, html, raw, api, toast } = GM;
  await GM.layout.init({ title: 'Settings', crumb: 'Administration' });
  const page = $('#page');
  let settings = [];

  const GROUP_ICON = { Receipt: 'receipt', 'Sales & returns': 'cash', Stock: 'box', Alerts: 'alert', Loyalty: 'sparkles', 'Forecast & ranking': 'trend' };

  page.innerHTML = html`
    <div class="page-head">
      <div><h1>Settings</h1><p>Rules the whole system uses. Every change is recorded in the activity log.</p></div>
    </div>
    <div class="grid grid-2" id="groups"><div class="card"><div class="card-body"><div class="skeleton" style="height:240px"></div></div></div></div>
    <div class="savebar" id="savebar" hidden>
      <span id="dirty-count"></span>
      <div class="row"><button class="btn btn-ghost" id="discard">Discard</button><button class="btn btn-primary" id="save">Save settings</button></div>
    </div>`;

  async function load() {
    settings = await api('/settings');
    const groups = {};
    for (const s of settings) (groups[s.group] = groups[s.group] || []).push(s);
    $('#groups').innerHTML = Object.entries(groups).map(([name, items]) => html`
      <section class="card">
        <div class="card-head"><div class="row"><span class="kpi-icon">${raw(icon(GROUP_ICON[name] || 'settings'))}</span><h2>${name}</h2></div>
          ${raw(name === 'Forecast & ranking' ? '<span class="badge" id="weights"></span>' : '')}</div>
        <div class="card-body flush" style="margin-top:12px">${raw(items.map(row).join(''))}</div>
      </section>`).join('');
    updateDirty();
  }

  function row(s) {
    const type = s.type === 'text' ? 'text' : 'number';
    const step = s.type === 'int' ? '1' : 'any';
    return html`<div class="setting" data-key="${s.key}">
      <div><label class="k" for="s-${s.key}">${s.description}</label><div class="d mono">${s.key}</div></div>
      <div class="input-group">
        <input class="input" id="s-${s.key}" data-key="${s.key}" type="${type}" ${raw(type === 'number' ? `step="${step}" inputmode="decimal"` : '')}
          ${raw(s.min !== undefined ? `min="${s.min}"` : '')} ${raw(s.max !== undefined ? `max="${s.max}"` : '')}
          value="${s.value}" ${raw(s.readOnly ? 'readonly' : '')}>
        ${raw(s.unit ? html`<span class="addon">${s.unit}</span>` : '')}
      </div>
    </div>`;
  }

  function changes() {
    const out = {};
    for (const input of $$('input[data-key]')) {
      const s = settings.find((x) => x.key === input.dataset.key);
      if (String(input.value).trim() !== s.value) out[s.key] = input.value;
    }
    return out;
  }

  function updateDirty() {
    const c = changes();
    $$('.setting').forEach((el) => el.classList.toggle('dirty', el.dataset.key in c));
    const n = Object.keys(c).length;
    $('#savebar').hidden = n === 0;
    $('#dirty-count').textContent = `${n} unsaved change${n === 1 ? '' : 's'}`;
    const w = $('#weights');
    if (w) {
      const sum = ['rank_weight_price', 'rank_weight_delivery', 'rank_weight_reliability']
        .reduce((a, k) => a + Number($(`input[data-key="${k}"]`).value || 0), 0);
      const ok = Math.abs(sum - 1) < 0.001;
      w.className = `badge ${ok ? 'good' : 'bad'}`;
      w.textContent = `Weights total ${sum.toFixed(2)}${ok ? '' : ' (must be 1.00)'}`;
    }
  }

  $('#groups').addEventListener('input', updateDirty);
  $('#discard').addEventListener('click', load);
  $('#save').addEventListener('click', async () => {
    const btn = $('#save');
    btn.classList.add('loading');
    try {
      const res = await api('/settings', { method: 'PUT', body: { values: changes() } });
      toast(res.changed.length ? `Saved ${res.changed.length} setting${res.changed.length === 1 ? '' : 's'}.` : 'Nothing changed.');
      await load();
    } catch (err) {
      toast(err.message, 'bad');
    } finally {
      btn.classList.remove('loading');
    }
  });
  addEventListener('beforeunload', (e) => { if (settings.length && Object.keys(changes()).length) { e.preventDefault(); e.returnValue = ''; } });
  load().catch((err) => toast(err.message, 'bad'));
})();
