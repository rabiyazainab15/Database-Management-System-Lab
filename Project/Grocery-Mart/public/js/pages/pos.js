/* global GM */
// Billing counter (FR-POS-01..10, FR-PAY-01..04). Keyboard and barcode-scanner first (NFR-08).
//   F2 scan   F4 customer   F8 hold   F9 pay   Esc clear   Del remove line   + / - quantity
//   Type "3*" before a code to add 3 at once.
(async () => {
  const { $, $$, icon, html, raw, api, fmt, modal, toast, confirm } = GM;
  const me = await GM.layout.init({ title: 'Billing', crumb: 'Sales' });
  const page = $('#page');
  const METHODS = [['CASH', 'Cash'], ['CARD', 'Card'], ['JAZZCASH', 'JazzCash'], ['EASYPAISA', 'Easypaisa'], ['BANK_TRANSFER', 'Bank']];

  let shift = null;
  let cart = [];            // { unitId, name, unitName, quantity, isLoose, manualDiscount }
  let quote = null;         // last priced bill from the server
  let customer = null;
  let heldSaleId = null;
  let discountToken = null; // manager approval for extra discounts
  let sel = -1;             // selected cart line
  let results = [];
  let resultSel = 0;
  let suggestTimer = null;  // live suggestions while typing
  let suggestSeq = 0;       // ignore answers to older keystrokes
  let quoteTimer;

  async function start() {
    shift = await api('/pos/shift');
    if (!shift) return openShiftScreen();
    renderCounter();
  }

  // ---------------- open shift ----------------
  async function openShiftScreen() {
    const counters = await api('/pos/counters');
    page.innerHTML = html`
      <div class="card open-shift">
        <div class="card-head"><div><h2>Open your shift</h2><p>Count the cash in the drawer before you start. At closing, the system compares it with what you should have.</p></div></div>
        <form class="card-body stack" id="open-form" novalidate>
          <div class="field"><label>Counter</label><div class="chips" id="counters" role="radiogroup">
            ${raw(counters.map((c, i) => html`<button type="button" class="chip" data-id="${c.id}" ${raw(c.busyWith ? 'disabled' : '')} aria-pressed="${String(!c.busyWith && counters.findIndex((x) => !x.busyWith) === i)}">${c.name}${c.busyWith ? ` · ${c.busyWith}` : ''}</button>`).join(''))}
          </div></div>
          <div class="field"><label for="oc">Opening cash in drawer</label><div class="input-group"><input class="input" id="oc" type="number" min="0" step="1" value="5000" required><span class="addon">Rs</span></div></div>
          <div class="form-error" id="oerr" hidden></div>
          <button class="btn btn-primary pay-btn" type="submit">${raw(icon('check'))}Open shift and start billing</button>
        </form>
      </div>`;
    $('#counters').addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (!b || b.disabled) return;
      $$('#counters .chip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
    });
    $('#open-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const chosen = $('#counters [aria-pressed="true"]');
      if (!chosen) { $('#oerr').hidden = false; $('#oerr').textContent = 'All counters are busy.'; return; }
      try {
        await api('/pos/shift/open', { method: 'POST', body: { counterId: Number(chosen.dataset.id), openingCash: Number($('#oc').value) } });
        toast('Shift opened. Happy billing!');
        start();
      } catch (err) { $('#oerr').hidden = false; $('#oerr').textContent = err.message; }
    });
  }

  // ---------------- counter screen ----------------
  function renderCounter() {
    page.innerHTML = html`
      <div class="pos-bar">
        <span class="chip-info">${raw(icon('receipt'))}<strong>${shift.counter}</strong></span>
        <span class="chip-info">${raw(icon('clock'))}Shift since ${fmt.dateTime(shift.openedAt)}</span>
        <span class="chip-info" id="shift-stats">${raw(icon('trend'))}${fmt.int(shift.bills)} bills · ${fmt.money(shift.sales)}</span>
        <span class="grow" style="flex:1"></span>
        <button class="btn" id="held-btn">${raw(icon('inbox'))}Held bills <span class="badge" id="held-n">${shift.held}</span></button>
        <a class="btn" href="/bills.html">${raw(icon('refresh'))}Returns & reprints</a>
        <button class="btn" id="close-shift">${raw(icon('logout'))}Close shift</button>
      </div>
      <div class="pos">
        <div class="card">
          <div class="scan">
            ${raw(icon('scan'))}
            <input class="input" id="scan" autocomplete="off" spellcheck="false" placeholder="Scan barcode, type a code, or search by name" aria-label="Scan or search">
            <div class="results" id="results" hidden role="listbox"></div>
            <div class="keys"><span><kbd>F2</kbd> scan</span><span><kbd>F4</kbd> customer</span><span><kbd>F8</kbd> hold</span><span><kbd>F9</kbd> pay</span><span><kbd>+</kbd><kbd>−</kbd> quantity</span><span><kbd>Del</kbd> remove</span><span><kbd>3*</kbd>code adds 3</span></div>
          </div>
          <div class="cart" id="cart"></div>
        </div>
        <div class="side">
          <div class="card cust" id="cust"></div>
          <div class="card">
            <div class="totals" id="totals"></div>
            <div style="padding:0 20px 20px" class="stack">
              <button class="btn btn-primary pay-btn" id="pay">${raw(icon('cash'))}Pay <kbd>F9</kbd></button>
              <div class="side-actions">
                <button class="btn" id="hold">Hold<kbd>F8</kbd></button>
                <button class="btn" id="disc">Discount</button>
                <button class="btn btn-danger" id="clear">Clear<kbd>Esc</kbd></button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    wire();
    renderCart();
    renderCustomer();
    $('#scan').focus();
  }

  // ---------------- cart ----------------
  function addToCart(item, qty = 1) {
    const i = cart.findIndex((c) => c.unitId === item.unitId && !c.manualDiscount);
    if (i >= 0 && !item.isLoose) { cart[i].quantity = Math.round((cart[i].quantity + qty) * 1000) / 1000; sel = i; }
    else { cart.push({ unitId: item.unitId, name: item.name, unitName: item.unitName, quantity: qty, isLoose: item.isLoose, manualDiscount: 0 }); sel = cart.length - 1; }
    refresh(true);
  }

  function refresh(flash = false) {
    renderCart(flash);
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(requote, 120);
  }

  async function requote() {
    if (!cart.length) { quote = null; renderCart(); renderTotals(); return; }
    try {
      quote = await api('/pos/quote', { method: 'POST', body: { lines: cart } });
      renderCart();
      renderTotals();
    } catch (err) {
      toast(err.message, 'bad');
    }
  }

  function renderCart(flash = false) {
    const box = $('#cart');
    if (!box) return;
    if (!cart.length) {
      box.innerHTML = html`<div class="cart-empty">${raw(icon('scan'))}<div><strong style="color:var(--text-2)">Ready for the next customer</strong><br>Scan an item or type its name.</div></div>`;
      renderTotals();
      return;
    }
    const q = quote && quote.lines.length === cart.length ? quote.lines : null;
    box.innerHTML = html`<div class="table-wrap"><table class="table">
      <thead><tr><th style="width:36px">#</th><th>Item</th><th style="width:170px">Quantity</th><th class="num">Price</th><th class="num">Discount</th><th class="num">Total</th><th style="width:44px"></th></tr></thead>
      <tbody>${raw(cart.map((c, i) => {
        const l = q && q[i];
        const short = l && l.shortBy > 0;
        return html`<tr data-i="${i}" class="${i === sel ? 'sel' : ''} ${flash && i === sel ? 'new' : ''}">
          <td class="muted">${i + 1}</td>
          <td><div class="cell-main">${c.name}</div><div class="cell-sub">${c.unitName}
            ${raw(l && l.promotion ? html` · <span class="badge brand">${l.promotion}</span>` : '')}
            ${raw(l && l.markdown > 0 ? ' · <span class="badge warn">Near-expiry markdown</span>' : '')}
            ${raw(c.manualDiscount ? html` · <span class="badge info">Extra discount ${fmt.money2(c.manualDiscount)}</span>` : '')}
            ${raw(short ? html` · <span class="badge bad">Only ${fmt.qty(l.availableBase, l.baseUnit)} in stock</span>` : '')}</div></td>
          <td><div class="qty"><button type="button" data-dec aria-label="Less">−</button><input data-q value="${c.quantity}" inputmode="decimal" aria-label="Quantity of ${c.name}"><button type="button" data-inc aria-label="More">+</button></div>
            ${raw(c.isLoose && c.unitName === 'Kilogram' ? `<span class="cell-sub"> kg</span>` : '')}</td>
          <td class="num">${l ? fmt.money2(l.unitPrice) : '…'}</td>
          <td class="num">${l && (l.discount + l.manualDiscount) > 0 ? `−${fmt.money2(l.discount + l.manualDiscount)}` : '—'}</td>
          <td class="num cell-main">${l ? fmt.money2(l.total) : '…'}</td>
          <td><button class="btn btn-ghost btn-icon btn-sm" data-del aria-label="Remove ${c.name}">${raw(icon('x'))}</button></td></tr>`;
      }).join(''))}</tbody></table></div>`;
    const selRow = $('tr.sel', box);
    if (selRow) selRow.scrollIntoView({ block: 'nearest' });
  }

  function renderTotals() {
    const t = quote || { subtotal: 0, discount: 0, tax: 0, total: 0, items: 0 };
    const items = cart.length;
    $('#totals').innerHTML = html`
      <div class="tr"><span>Items</span><strong>${items}</strong></div>
      <div class="tr"><span>Subtotal</span><strong>${fmt.money2(t.subtotal)}</strong></div>
      <div class="tr"><span>Discounts</span><strong style="color:${t.discount ? 'var(--good)' : 'inherit'}">${t.discount ? '−' : ''}${fmt.money2(t.discount)}</strong></div>
      <div class="tr"><span>GST included</span><span>${fmt.money2(t.tax)}</span></div>
      <div class="grand"><span>Total</span><strong>${fmt.money2(t.total)}</strong></div>`;
    $('#pay').disabled = !items;
  }

  // ---------------- customer (loyalty) ----------------
  function renderCustomer() {
    const box = $('#cust');
    if (customer) {
      box.innerHTML = html`<div class="label" style="margin-bottom:8px">Customer</div>
        <div class="cust-chip"><span class="avatar">${fmt.initials(customer.name || customer.phone)}</span>
          <div class="grow" style="flex:1;min-width:0"><div class="cell-main">${customer.name || 'Customer'}</div><div class="cell-sub">${customer.phone} · ${customer.tier} · <strong>${fmt.int(customer.points)} points</strong></div></div>
          <button class="btn btn-ghost btn-icon btn-sm" id="cust-x" aria-label="Remove customer">${raw(icon('x'))}</button></div>`;
      $('#cust-x').addEventListener('click', () => { customer = null; renderCustomer(); });
      return;
    }
    box.innerHTML = html`<label class="label" for="phone" style="display:block;margin-bottom:8px">Customer phone <span class="muted small">(optional, for points)</span></label>
      <div class="row"><input class="input" id="phone" inputmode="tel" placeholder="03xx xxxxxxx  (F4)" autocomplete="off"><button class="btn" id="find-cust">Find</button></div>
      <div id="cust-results" class="small" style="margin-top:8px"></div>`;
    const find = async () => {
      const phone = $('#phone').value.trim();
      if (phone.replace(/\D/g, '').length < 4) return;
      const list = await api(`/pos/customers?phone=${encodeURIComponent(phone)}`);
      $('#cust-results').innerHTML = list.length
        ? list.map((c) => html`<button class="result" data-c="${c.id}"><span><strong>${c.name || 'Customer'}</strong> · ${c.phone}</span><span class="badge">${c.tier}</span><span class="muted">${fmt.int(c.points)} pts</span></button>`).join('')
        : html`<div class="row between"><span class="muted">No customer with this number.</span><button class="btn btn-sm" id="new-cust">${raw(icon('plus'))}Add</button></div>`;
      $$('[data-c]', $('#cust-results')).forEach((b) => b.addEventListener('click', () => { customer = list.find((c) => c.id === Number(b.dataset.c)); renderCustomer(); $('#scan').focus(); }));
      const nb = $('#new-cust');
      if (nb) nb.addEventListener('click', async () => {
        const c = await modal({ title: 'New customer', submitText: 'Add customer',
          body: html`<div class="field"><label for="nc-p">Phone</label><input class="input" id="nc-p" name="phone" value="${phone}" required></div>
                     <div class="field"><label for="nc-n">Name</label><input class="input" id="nc-n" name="name" placeholder="Optional"></div>`,
          onSubmit: (f) => api('/pos/customers', { method: 'POST', body: { phone: f.phone.value, name: f.name.value } }) });
        if (c) { customer = c; renderCustomer(); toast('Customer added. They earn points from this bill.'); }
      });
    };
    $('#find-cust').addEventListener('click', find);
    $('#phone').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
  }

  // ---------------- scanning & search ----------------
  async function onScan(raw0) {
    let text = raw0.trim();
    if (!text) return;
    let qty = null;
    const m = text.match(/^(\d+(?:\.\d+)?)\s*\*\s*(.+)$/);  // "3*CODE"
    if (m) { qty = Number(m[1]); text = m[2]; }
    $('#scan').value = '';
    hideResults();
    try {
      const item = await api(`/products/lookup?code=${encodeURIComponent(text)}`);
      return addItem(item, qty);
    } catch { /* not a code: search by name */ }
    const list = await api(`/pos/search?q=${encodeURIComponent(text)}`);
    if (!list.length) { toast(`Nothing matches "${text}" (EC-11). Try another name.`, 'bad'); $('#scan').value = text; return; }
    if (list.length === 1) return addItem(list[0], qty);
    showResults(list, qty);
  }

  async function addItem(item, qty) {
    if (item.isLoose && !qty) {
      const w = await modal({ title: `${item.name}`, subtitle: `Weigh it, then type the amount in ${item.unitName === 'Kilogram' ? 'kg' : item.unitName}.`, submitText: 'Add',
        body: html`<div class="field"><label for="wt">Quantity</label><div class="input-group"><input class="input" id="wt" name="qty" type="number" step="0.001" min="0.001" required style="font-size:20px;height:50px"><span class="addon">${item.unitName === 'Kilogram' ? 'kg' : item.unitName}</span></div>
          <span class="hint">e.g. 0.75 for 750 g (FR-POS-03)</span></div>`,
        onSubmit: (f) => { const v = Number(f.qty.value); if (!(v > 0)) throw new Error('Type the weight.'); return v; } });
      $('#scan').focus();
      if (!w) return;
      qty = w;
    }
    if (!item.isLoose && qty && qty !== Math.floor(qty)) { toast('Packaged items are sold in whole numbers.', 'bad'); return; }
    addToCart(item, qty || 1);
    $('#scan').focus();
  }

  // Live suggestions: from the first letter typed, show matching products (e -> Eggs ...).
  // Pure digits are left alone, so a barcode scanner (digits + Enter) is never slowed down.
  function suggest() {
    clearTimeout(suggestTimer);
    const value = $('#scan').value;
    const m = value.trim().match(/^(?:(\d+(?:\.\d+)?)\s*\*\s*)?(.*)$/);
    const text = m[2].trim();
    if (!text || /^\d+$/.test(text)) { hideResults(); return; }
    const seq = ++suggestSeq;
    suggestTimer = setTimeout(async () => {
      let list;
      try { list = await api(`/pos/search?q=${encodeURIComponent(text)}`); } catch { return; }
      if (seq !== suggestSeq || $('#scan').value !== value) return; // user kept typing or already pressed Enter
      if (!list.length) { hideResults(); return; }
      showResults(list, m[1] ? Number(m[1]) : null, text);
    }, 120);
  }

  // the typed letters are shown in bold inside each name
  function highlight(name, q) {
    const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1;
    if (i < 0) return html`${name}`;
    return html`${name.slice(0, i)}<mark class="hit">${name.slice(i, i + q.length)}</mark>${name.slice(i + q.length)}`;
  }

  function showResults(list, qty, q = '') {
    results = list.map((r) => ({ ...r, qty }));
    resultSel = 0;
    const box = $('#results');
    box.innerHTML = results.map((r, i) => html`<button class="result" role="option" data-r="${i}" aria-selected="${String(i === 0)}">
      <span><span class="cell-main">${raw(highlight(r.name, q))}</span> <span class="cell-sub">· ${r.unitName}${r.barcode ? '' : r.internalCode ? ` · code ${r.internalCode}` : ''}</span></span>
      <span class="cell-sub">${fmt.qty(r.stock, r.baseUnit)} left</span><strong class="tabular">${fmt.money2(r.price)}</strong></button>`).join('');
    box.hidden = false;
    $$('[data-r]', box).forEach((b) => b.addEventListener('mousedown', (e) => { e.preventDefault(); pickResult(Number(b.dataset.r)); }));
  }
  function hideResults() { clearTimeout(suggestTimer); suggestSeq++; const b = $('#results'); if (b) b.hidden = true; results = []; }
  function pickResult(i) { const r = results[i]; $('#scan').value = ''; hideResults(); addItem(r, r.qty); }

  // ---------------- payment (FR-PAY-01..03) ----------------
  async function pay() {
    if (!cart.length) return;
    await requote();
    if (!quote) return;
    if (quote.lines.some((l) => l.shortBy > 0)) { toast('Some items are short of stock. Change the quantity first.', 'bad'); return; }
    const total = quote.total;
    const maxPts = customer ? Math.min(customer.points, Math.floor(total)) : 0;
    const quick = [...new Set([Math.ceil(total), Math.ceil(total / 100) * 100, Math.ceil(total / 500) * 500, Math.ceil(total / 1000) * 1000, 5000])].filter((v) => v >= total).slice(0, 5);
    const result = await modal({
      title: 'Take payment', width: 620, submitText: 'Complete sale',
      body: html`<div class="big-total"><div class="l">Amount due</div><div class="v" id="due">${fmt.money2(total)}</div></div>
        ${raw(maxPts > 0 ? html`<div class="field"><label for="pts">Use loyalty points <span class="muted small">(${fmt.int(customer.points)} available · 1 point = Rs 1)</span></label>
          <div class="input-group"><input class="input" id="pts" type="number" min="0" max="${maxPts}" step="1" value="0"><span class="addon">points</span></div></div>` : '')}
        <div class="field"><label>Paid by</label><div class="segmented" id="pm">${raw(METHODS.map(([k, l], i) => html`<button type="button" data-m="${k}" aria-pressed="${String(i === 0)}">${l}</button>`).join(''))}</div></div>
        <div id="cash-box" class="stack" style="gap:10px">
          <div class="field"><label for="recv">Cash received</label><div class="input-group"><input class="input" id="recv" type="number" min="0" step="1" value="${Math.ceil(total)}" style="font-size:20px;height:50px"><span class="addon">Rs</span></div></div>
          <div class="quick-cash">${raw(quick.map((v) => html`<button type="button" data-q="${v}">${fmt.int(v)}</button>`).join(''))}</div>
          <div class="change" id="change"></div>
        </div>
        <div id="online-box" class="field" hidden><label for="ref">Transaction reference number</label><input class="input" id="ref" placeholder="From the card slip or the JazzCash / Easypaisa message" autocomplete="off"><span class="hint">Must be unique. No live gateway: the card machine or QR takes the money.</span></div>
        <label class="switch"><input type="checkbox" id="split"><span class="track"></span><span>Split: part cash, rest by another method</span></label>
        <div id="split-box" class="form-grid" hidden>
          <div class="field"><label for="split-cash">Cash part</label><div class="input-group"><input class="input" id="split-cash" type="number" min="1" step="1"><span class="addon">Rs</span></div></div>
          <div class="field"><label for="split-ref">Reference for the rest</label><input class="input" id="split-ref" placeholder="Reference number"></div>
        </div>`,
      async onSubmit() {
        const method = $('#pm [aria-pressed="true"]').dataset.m;
        const points = $('#pts') ? Math.max(0, Math.floor(Number($('#pts').value) || 0)) : 0;
        const due = Math.round((total - points) * 100) / 100;
        let payments;
        if ($('#split').checked) {
          const cashPart = Number($('#split-cash').value);
          if (!(cashPart > 0 && cashPart < due)) throw new Error('The cash part must be between 0 and the amount due.');
          const other = method === 'CASH' ? 'CARD' : method;
          payments = [{ method: 'CASH', amount: cashPart, amountReceived: cashPart }, { method: other, amount: null, referenceNo: $('#split-ref').value }];
        } else if (method === 'CASH') {
          const received = Number($('#recv').value);
          if (due > 0 && !(received >= due)) throw new Error('Cash received is less than the amount due.');
          payments = due > 0 ? [{ method: 'CASH', amount: null, amountReceived: received }] : [];
        } else {
          payments = [{ method, amount: null, referenceNo: $('#ref').value }];
        }
        if (!payments.length) payments = [{ method: 'CASH', amount: null, amountReceived: 0 }];
        const r = await api('/pos/checkout', { method: 'POST', body: {
          lines: cart, customerId: customer ? customer.id : null, payments, redeemPoints: points,
          approvalToken: discountToken, heldSaleId } });
        const cashPay = payments.find((p) => p.method === 'CASH');
        return { ...r, change: method === 'CASH' && !$('#split').checked && cashPay ? Math.max(0, cashPay.amountReceived - due) : 0 };
      },
    });
    if (result) done(result);
    else $('#scan').focus();
  }

  // payment dialog behaviour
  document.addEventListener('click', (e) => {
    const m = e.target.closest('#pm [data-m]');
    if (m) {
      $$('#pm button').forEach((b) => b.setAttribute('aria-pressed', String(b === m)));
      const cash = m.dataset.m === 'CASH';
      $('#cash-box').hidden = !cash;
      $('#online-box').hidden = cash || $('#split').checked;
      if (!cash) setTimeout(() => $('#ref').focus(), 0);
    }
    const q = e.target.closest('.quick-cash [data-q]');
    if (q) { $('#recv').value = q.dataset.q; updateChange(); }
  });
  document.addEventListener('input', (e) => { if (['recv', 'pts'].includes(e.target.id)) updateChange(); });
  document.addEventListener('change', (e) => {
    if (e.target.id !== 'split') return;
    $('#split-box').hidden = !e.target.checked;
    const cash = $('#pm [aria-pressed="true"]').dataset.m === 'CASH';
    $('#cash-box').hidden = e.target.checked || !cash;
    $('#online-box').hidden = e.target.checked || cash;
  });
  function updateChange() {
    if (!quote || !$('#change')) return;
    const pts = $('#pts') ? Number($('#pts').value) || 0 : 0;
    const due = quote.total - pts;
    $('#due').textContent = fmt.money2(due);
    const d = (Number($('#recv').value) || 0) - due;
    $('#change').className = `change ${d < 0 ? 'short' : ''}`;
    $('#change').innerHTML = d < 0 ? html`<span>Still due</span><span>${fmt.money2(-d)}</span>` : html`<span>Change to give</span><span>${fmt.money2(d)}</span>`;
  }
  new MutationObserver(() => { if ($('#change') && !$('#change').textContent) updateChange(); }).observe(document.body, { childList: true });

  async function done(r) {
    cart = []; quote = null; customer = null; heldSaleId = null; discountToken = null; sel = -1;
    const fresh = await api('/pos/shift');
    shift = fresh;
    renderCart(); renderCustomer(); renderTotals();
    $('#shift-stats').innerHTML = `${icon('trend')}${fmt.int(shift.bills)} bills · ${fmt.money(shift.sales)}`;
    await modal({
      title: 'Sale complete', submitText: 'Next customer', cancelText: 'Close',
      body: html`<div class="success"><div class="tick">${raw(icon('check'))}</div>
        <div class="muted">Bill <strong class="mono">${r.billNo}</strong></div>
        ${raw(r.change > 0 ? html`<div class="big-total"><div class="l">Give change</div><div class="v" style="color:var(--good)">${fmt.money2(r.change)}</div></div>` : '')}
        <a class="btn" href="/receipt.html?bill=${encodeURIComponent(r.billNo)}&print=1" target="_blank" rel="noopener">${raw(icon('receipt'))}Print receipt</a></div>`,
    });
    $('#scan').focus();
  }

  // ---------------- hold, discount, clear, close ----------------
  async function hold() {
    if (!cart.length) return;
    try {
      await api('/pos/holds', { method: 'POST', body: { lines: cart.map((c) => ({ ...c, manualDiscount: 0 })), customerId: customer ? customer.id : null } });
      if (heldSaleId) await api(`/pos/holds/${heldSaleId}`, { method: 'DELETE' });
      cart = []; quote = null; customer = null; heldSaleId = null; sel = -1;
      renderCart(); renderCustomer();
      shift = await api('/pos/shift');
      $('#held-n').textContent = shift.held;
      toast('Bill put on hold.');
    } catch (err) { toast(err.message, 'bad'); }
    $('#scan').focus();
  }

  async function showHeld() {
    const list = await api('/pos/holds');
    if (!list.length) { toast('No held bills.', 'bad'); return; }
    const pick = await modal({
      title: 'Held bills', submitText: 'Close', cancelText: 'Cancel',
      body: html`<ul class="list" style="margin:0 -22px">${raw(list.map((h) => html`<li>
        <span class="status-icon info">${raw(icon('inbox'))}</span>
        <div class="grow"><div class="title">${h.items} items · ${fmt.money2(h.total)}</div><div class="meta">Held ${fmt.dateTime(h.heldAt)}${h.phone ? ` · ${h.customerName || h.phone}` : ''}</div></div>
        <button type="button" class="btn btn-sm btn-primary" data-resume="${h.id}">Resume</button>
        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-drop="${h.id}" aria-label="Delete held bill">${raw(icon('x'))}</button></li>`).join(''))}</ul>`,
    });
    void pick;
  }
  document.addEventListener('click', async (e) => {
    const r = e.target.closest('[data-resume]');
    const d = e.target.closest('[data-drop]');
    if (!r && !d) return;
    const id = Number((r || d).dataset.resume || (r || d).dataset.drop);
    $('.modal-backdrop')?.remove();
    if (d) {
      await api(`/pos/holds/${id}`, { method: 'DELETE' });
      shift = await api('/pos/shift'); $('#held-n').textContent = shift.held;
      toast('Held bill deleted.');
      return;
    }
    if (cart.length && !(await confirm('Replace the current bill?', 'The items on screen will be cleared.', { confirmText: 'Resume held bill' }))) return;
    const h = await api(`/pos/holds/${id}`);
    const items = await Promise.all(h.lines.map((l) => api('/pos/quote', { method: 'POST', body: { lines: [{ unitId: l.unitId, quantity: l.quantity }] } })));
    cart = items.map((q) => ({ unitId: q.lines[0].unitId, name: q.lines[0].name, unitName: q.lines[0].unitName, quantity: q.lines[0].quantity, isLoose: q.lines[0].isLoose, manualDiscount: 0 }));
    customer = h.customerId ? { id: h.customerId, phone: h.phone, name: h.name, tier: h.tier, points: h.points } : null;
    heldSaleId = id; sel = cart.length - 1;
    renderCustomer(); refresh();
    toast('Held bill resumed.');
  });

  async function extraDiscount() {
    if (sel < 0 || !cart[sel]) { toast('Select a line first.', 'bad'); return; }
    const line = cart[sel];
    const ql = quote && quote.lines[sel];
    const r = await modal({
      title: 'Extra discount', subtitle: `${line.name} · ${ql ? fmt.money2(ql.gross) : ''}. A manager must approve (FR-USR-05). Big discounts are flagged for review.`,
      submitText: 'Approve discount',
      body: html`<div class="field"><label for="dv">Discount amount</label><div class="input-group"><input class="input" id="dv" name="amount" type="number" min="0" step="1" value="${line.manualDiscount || ''}" required><span class="addon">Rs</span></div></div>
        <div class="form-grid"><div class="field"><label for="mu">Manager username</label><input class="input" id="mu" name="u" autocomplete="off" required></div>
        <div class="field"><label for="mp">Manager password</label><input class="input" id="mp" name="p" type="password" autocomplete="off" required></div></div>`,
      async onSubmit(f) {
        const amount = Number(f.amount.value);
        if (!(amount >= 0)) throw new Error('Type the discount.');
        if (ql && amount > ql.gross) throw new Error('The discount is more than the line amount.');
        const a = await api('/pos/approve', { method: 'POST', body: { purpose: 'DISCOUNT', username: f.u.value, password: f.p.value } });
        return { amount, ...a };
      },
    });
    if (r) { line.manualDiscount = r.amount; discountToken = r.token; toast(`Discount approved by ${r.approver}.`); refresh(); }
    $('#scan').focus();
  }

  async function closeShift() {
    if (cart.length) { toast('Finish or hold the current bill first.', 'bad'); return; }
    const r = await modal({
      title: 'Close shift', subtitle: 'Count the cash in the drawer and type the total. You will see the difference after closing.', submitText: 'Close shift',
      body: '<div class="field"><label for="cc">Cash counted in drawer</label><div class="input-group"><input class="input" id="cc" name="cash" type="number" min="0" step="1" required style="font-size:20px;height:50px"><span class="addon">Rs</span></div></div>',
      onSubmit: (f) => api('/pos/shift/close', { method: 'POST', body: { countedCash: Number(f.cash.value) } }),
    });
    if (!r) return;
    const rep = await api(`/pos/shift/${r.id}/report`);
    const diff = Number(rep.difference);
    await modal({
      title: 'Shift closed', submitText: 'Done', cancelText: 'Close',
      body: html`<div class="stack" style="gap:8px">
        ${raw([['Opening cash', rep.opening_cash], ['Cash sales', rep.cash_sales], ['Cash refunds', -rep.cash_refunds], ['Expected in drawer', rep.expected_cash], ['You counted', rep.counted_cash]]
          .map(([k, v]) => html`<div class="row between"><span class="muted">${k}</span><strong class="tabular">${fmt.money2(v)}</strong></div>`).join(''))}
        <div class="change ${diff < 0 ? 'short' : ''}"><span>${diff === 0 ? 'Drawer matches' : diff < 0 ? 'Shortage' : 'Excess'}</span><span>${fmt.money2(Math.abs(diff))}</span></div>
        <div class="muted small">${fmt.int(rep.bills)} bills · ${fmt.money(rep.sales_total)} sales · ${rep.voids} cancelled.${diff !== 0 ? ' The difference is recorded and shown to the manager (EC-12).' : ''}</div></div>`,
    });
    shift = null; start();
  }

  async function clearBill() {
    if (!cart.length) return;
    if (!(await confirm('Clear this bill?', 'All items on screen will be removed. Nothing has been charged.', { confirmText: 'Clear bill', danger: true }))) return;
    cart = []; quote = null; customer = null; sel = -1; discountToken = null;
    if (heldSaleId) { await api(`/pos/holds/${heldSaleId}`, { method: 'DELETE' }); heldSaleId = null; }
    renderCart(); renderCustomer();
    $('#scan').focus();
  }

  // ---------------- wiring ----------------
  function wire() {
    const scan = $('#scan');
    scan.addEventListener('keydown', (e) => {
      if (!$('#results').hidden && results.length) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          resultSel = (resultSel + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
          $$('#results [data-r]').forEach((b, i) => b.setAttribute('aria-selected', String(i === resultSel)));
          return;
        }
        if (e.key === 'Enter') { e.preventDefault(); pickResult(resultSel); return; }
        if (e.key === 'Escape') { e.preventDefault(); hideResults(); return; }
      }
      if (e.key === 'Enter') { e.preventDefault(); onScan(scan.value); }
    });
    scan.addEventListener('input', suggest);
    scan.addEventListener('blur', () => setTimeout(hideResults, 150));
    $('#cart').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-i]');
      if (!tr) return;
      const i = Number(tr.dataset.i);
      sel = i;
      if (e.target.closest('[data-del]')) { cart.splice(i, 1); sel = Math.min(sel, cart.length - 1); refresh(); return; }
      if (e.target.closest('[data-inc]')) { changeQty(i, 1); return; }
      if (e.target.closest('[data-dec]')) { changeQty(i, -1); return; }
      $$('#cart tr').forEach((r) => r.classList.toggle('sel', r === tr));
    });
    $('#cart').addEventListener('change', (e) => {
      if (!e.target.matches('[data-q]')) return;
      const i = Number(e.target.closest('tr').dataset.i);
      const v = Number(e.target.value);
      if (!(v > 0)) { e.target.value = cart[i].quantity; return; }
      if (!cart[i].isLoose && v !== Math.floor(v)) { toast('Packaged items are sold in whole numbers.', 'bad'); e.target.value = cart[i].quantity; return; }
      cart[i].quantity = v; refresh();
    });
    $('#pay').addEventListener('click', pay);
    $('#hold').addEventListener('click', hold);
    $('#disc').addEventListener('click', extraDiscount);
    $('#clear').addEventListener('click', clearBill);
    $('#held-btn').addEventListener('click', showHeld);
    $('#close-shift').addEventListener('click', closeShift);
  }

  function changeQty(i, d) {
    const c = cart[i];
    const step = c.isLoose ? 0.25 : 1;
    const v = Math.round((c.quantity + d * step) * 1000) / 1000;
    if (v <= 0) { cart.splice(i, 1); sel = Math.min(i, cart.length - 1); } else c.quantity = v;
    refresh();
  }

  document.addEventListener('keydown', (e) => {
    if (!shift || $('.modal-backdrop')) return;
    const inField = e.target.closest('input, select, textarea') && e.target.id !== 'scan';
    if (e.key === 'F2') { e.preventDefault(); $('#scan').focus(); }
    else if (e.key === 'F4') { e.preventDefault(); if (customer) { customer = null; renderCustomer(); } $('#phone')?.focus(); }
    else if (e.key === 'F8') { e.preventDefault(); hold(); }
    else if (e.key === 'F9') { e.preventDefault(); pay(); }
    else if (e.key === 'Escape' && !inField) { e.preventDefault(); clearBill(); }
    else if (!inField && sel >= 0 && cart[sel] && $('#scan').value === '') {
      if (e.key === '+' || e.key === '=') { e.preventDefault(); changeQty(sel, 1); }
      else if (e.key === '-') { e.preventDefault(); changeQty(sel, -1); }
      else if (e.key === 'Delete') { e.preventDefault(); cart.splice(sel, 1); sel = Math.min(sel, cart.length - 1); refresh(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); sel = Math.max(0, Math.min(cart.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); renderCart(); }
    }
  });
  addEventListener('beforeunload', (e) => { if (cart.length) { e.preventDefault(); e.returnValue = ''; } });

  start().catch((err) => toast(err.message, 'bad'));
  void me;
})();
