/* global GM */
// Printed invoice (FR-POS-07) and reprint of any old bill (FR-POS-10). 80 mm thermal layout.
(async () => {
  const { $, html, raw, api, fmt } = GM;
  const params = new URLSearchParams(location.search);
  const billNo = params.get('bill');
  const box = $('#receipt');
  $('#print').addEventListener('click', () => print());
  if (!billNo) { box.textContent = 'No bill number.'; return; }
  try {
    const b = await api(`/pos/bills/${encodeURIComponent(billNo)}`);
    document.title = `Receipt ${b.billNo}`;
    const money = (n) => (Math.round(n * 100) / 100).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const q = (l) => (l.isLoose ? `${fmt.num(l.quantity)} ${l.unitName === 'Kilogram' ? 'kg' : l.unitName}` : `${fmt.num(l.quantity)} x ${l.unitName}`);
    box.innerHTML = html`
      <h1>${b.shop.mart_name}</h1>
      <div class="c">${b.shop.mart_address}<br>Tel ${b.shop.mart_phone}</div>
      <hr>
      ${raw(b.status === 'VOIDED' ? html`<div class="void">CANCELLED</div><div class="c">${b.voidReason} · approved by ${b.voidApprovedBy}</div><hr>` : '')}
      <table>
        <tr><td>Bill</td><td class="r">${b.billNo}</td></tr>
        <tr><td>Date</td><td class="r">${fmt.dateTime(b.completedAt)}</td></tr>
        <tr><td>Counter</td><td class="r">${b.counter}</td></tr>
        <tr><td>Cashier</td><td class="r">${b.cashier}</td></tr>
        ${raw(b.customerPhone ? html`<tr><td>Customer</td><td class="r">${b.customerName || ''} ${b.customerPhone.replace(/\d(?=\d{4})/g, '•')}</td></tr>` : '')}
      </table>
      <hr>
      <table>
        ${raw(b.lines.map((l) => html`
          <tr><td colspan="2">${l.name}</td></tr>
          <tr><td>&nbsp;&nbsp;${q(l)} @ ${money(l.unitPrice)}</td><td class="r">${money(l.total + l.discount)}</td></tr>
          ${raw(l.discount > 0 ? html`<tr><td>&nbsp;&nbsp;${l.promotion || 'Discount'}</td><td class="r">-${money(l.discount)}</td></tr>` : '')}`).join(''))}
      </table>
      <hr>
      <table>
        <tr><td>Subtotal</td><td class="r">${money(b.subtotal)}</td></tr>
        ${raw(b.discount > 0 ? html`<tr><td>You saved</td><td class="r">-${money(b.discount)}</td></tr>` : '')}
        <tr class="big"><td>TOTAL Rs</td><td class="r">${money(b.total)}</td></tr>
      </table>
      <hr>
      <table>
        ${raw(b.payments.map((p) => html`<tr><td>${p.methodName}${p.reference ? ` (${p.reference.slice(-6)})` : ''}</td><td class="r">${money(p.method === 'CASH' ? p.received : p.amount)}</td></tr>
          ${raw(p.method === 'CASH' && p.changeGiven > 0 ? html`<tr><td>Change</td><td class="r">${money(p.changeGiven)}</td></tr>` : '')}`).join(''))}
      </table>
      <hr>
      <div>Tax breakdown (prices include GST)</div>
      <table>${raw(b.taxes.map((t) => html`<tr><td>GST ${fmt.num(t.rate)}% on ${money(t.taxable)}</td><td class="r">${money(t.tax)}</td></tr>`).join(''))}</table>
      ${raw(b.points.earned || b.points.redeemed ? html`<hr><table>
        ${raw(b.points.redeemed ? html`<tr><td>Points used</td><td class="r">${fmt.int(b.points.redeemed)}</td></tr>` : '')}
        ${raw(b.points.earned ? html`<tr><td>Points earned</td><td class="r">${fmt.int(b.points.earned)}</td></tr>` : '')}
        <tr><td>Points balance</td><td class="r">${fmt.int(b.points.balance || 0)}</td></tr></table>` : '')}
      ${raw(b.returns.length ? html`<hr>${raw(b.returns.map((r) => html`<div>Return ${fmt.dateTime(r.time)}: refunded Rs ${money(r.refunded || 0)}</div>`).join(''))}` : '')}
      <hr>
      <div class="c">Returns accepted within ${b.shop.return_days} days with this receipt.<br>Frozen and fresh meat are not returnable.<br><br>Thank you for shopping with us!</div>`;
    if (params.get('print') === '1') setTimeout(() => print(), 400);
  } catch (err) {
    box.textContent = err.message;
  }
})();
