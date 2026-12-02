/* global GM */
// Supplier form, shared by suppliers.js and supplier.js
GM.supplierForm = (s) => GM.html`<div class="form-grid">
  <div class="field full"><label for="s-name">Name</label><input class="input" id="s-name" name="name" value="${s.name || ''}" required></div>
  <div class="field"><label for="s-cp">Contact person</label><input class="input" id="s-cp" name="contactPerson" value="${s.contactPerson || ''}"></div>
  <div class="field"><label for="s-ph">Phone</label><input class="input" id="s-ph" name="phone" value="${s.phone || ''}" inputmode="tel"></div>
  <div class="field"><label for="s-em">Email</label><input class="input" id="s-em" name="email" type="email" value="${s.email || ''}"></div>
  <div class="field"><label for="s-ad">Address</label><input class="input" id="s-ad" name="address" value="${s.address || ''}"></div>
  <div class="field"><label for="s-lt">Lead time</label><div class="input-group"><input class="input" id="s-lt" name="leadTimeDays" type="number" min="1" step="1" value="${s.leadTimeDays ?? 2}" required><span class="addon">days</span></div><span class="hint">Days from order to delivery</span></div>
  <div class="field"><label for="s-pt">Payment terms</label><div class="input-group"><input class="input" id="s-pt" name="paymentTermsDays" type="number" min="0" step="1" value="${s.paymentTermsDays ?? 15}" required><span class="addon">days</span></div><span class="hint">Days after delivery that payment is due</span></div>
</div>`;
GM.readSupplierForm = (f) => ({
  name: f.name.value, contactPerson: f.contactPerson.value, phone: f.phone.value, email: f.email.value, address: f.address.value,
  leadTimeDays: Number(f.leadTimeDays.value), paymentTermsDays: Number(f.paymentTermsDays.value),
});

// Record a payment to a supplier (FR-FIN-03). Used by finance.js and supplier.js.
// suppliers: [{ id, name, balance, overdue }]; preselect: supplier id
GM.recordSupplierPayment = async (suppliers, preselect, amount) => {
  const { html, raw, api, fmt, modal, toast, $ } = GM;
  const owing = suppliers.filter((s) => s.balance > 0.005);
  if (!owing.length) { toast('Nothing is owed to any supplier.', 'bad'); return false; }
  const first = owing.find((s) => s.id === preselect) || owing[0];
  const ok = await modal({
    title: 'Pay a supplier', submitText: 'Record payment',
    subtitle: 'Full or part payment. The oldest delivery is paid first. A payment is never edited; a mistake is reversed.',
    body: html`<div class="field"><label for="sp-s">Supplier</label><select class="select" id="sp-s" name="supplierId">
        ${raw(owing.map((s) => html`<option value="${s.id}" data-bal="${s.balance}" ${raw(s.id === first.id ? 'selected' : '')}>${s.name} · owed ${fmt.money(s.balance)}${s.overdue > 0 ? ` (${fmt.money(s.overdue)} overdue)` : ''}</option>`).join(''))}</select></div>
      <div class="form-grid">
        <div class="field"><label for="sp-a">Amount</label><div class="input-group"><input class="input" id="sp-a" name="amount" type="number" min="1" step="0.01" value="${amount || first.balance}" required><span class="addon">Rs</span></div></div>
        <div class="field"><label for="sp-m">Paid by</label><select class="select" id="sp-m" name="method"><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="CARD">Card</option></select></div>
        <div class="field full"><label for="sp-r">Reference</label><input class="input" id="sp-r" name="ref" placeholder="IBFT / cheque number (not needed for cash)"></div>
      </div>`,
    onSubmit: (f) => api('/finance/supplier-payments', { method: 'POST', body: { supplierId: Number(f.supplierId.value), amount: Number(f.amount.value), method: f.method.value, referenceNo: f.ref.value } }),
  });
  if (ok) toast('Payment recorded. The supplier balance is updated.');
  void $;
  return !!ok;
};
document.addEventListener('change', (e) => {
  if (e.target.id !== 'sp-s') return;
  const opt = e.target.selectedOptions[0];
  const a = document.querySelector('#sp-a');
  if (opt && a) a.value = opt.dataset.bal;
});
