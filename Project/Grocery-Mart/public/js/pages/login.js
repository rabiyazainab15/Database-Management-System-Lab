/* global GM */
(() => {
  const { $, icon, html, raw, api } = GM;
  const form = $('#login-form');
  const errBox = $('#error');
  const pw = $('#password');
  const toggle = $('#toggle-pw');

  $('#art-logo').innerHTML = icon('logo');
  $('#features').innerHTML = [
    ['scan', 'Fast billing', 'Barcode, weight and split payments'],
    ['layers', 'Batch & expiry', 'First-expiry-first-out stock'],
    ['truck', 'Purchasing', 'Orders, deliveries and supplier ranking'],
    ['trend', 'Profit reports', 'Exact batch cost, daily to monthly'],
  ].map(([i, t, d]) => html`<div class="feature">${raw(icon(i))}<div><strong>${t}</strong><span>${d}</span></div></div>`).join('');

  const showPw = (on) => {
    pw.type = on ? 'text' : 'password';
    toggle.innerHTML = icon(on ? 'eyeOff' : 'eye');
    toggle.setAttribute('aria-label', on ? 'Hide password' : 'Show password');
  };
  showPw(false);
  toggle.addEventListener('click', () => showPw(pw.type === 'password'));
  pw.addEventListener('keyup', (e) => $('#caps').classList.toggle('on', e.getModifierState && e.getModifierState('CapsLock')));

  // already logged in? go straight in
  api('/auth/me').then(() => go()).catch(() => {});

  function go() {
    const next = new URLSearchParams(location.search).get('next');
    location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard.html';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const username = form.username.value.trim();
    const password = form.password.value;
    if (!username || !password) {
      errBox.innerHTML = html`${raw(icon('alertCircle'))}<span>Enter your username and password.</span>`;
      errBox.hidden = false;
      (username ? pw : form.username).focus();
      return;
    }
    const btn = $('#submit');
    btn.classList.add('loading');
    try {
      await api('/auth/login', { method: 'POST', body: { username, password } });
      go();
    } catch (err) {
      errBox.innerHTML = html`${raw(icon('alertCircle'))}<span>${err.message}</span>`;
      errBox.hidden = false;
      pw.value = '';
      pw.focus();
      btn.classList.remove('loading');
    }
  });

  form.username.focus();
})();
