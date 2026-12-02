// Shared helpers for every page: API calls, DOM building, formatting, modals, toasts, charts.
/* exported GM */
const GM = (() => {
  // ---------- icons (24x24 stroke icons) ----------
  const ICONS = {
    logo: '<path d="M6 7h12l-1.2 9.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8z"/><path d="M9 7V5.5a3 3 0 0 1 6 0V7"/><path d="M9.5 11.5c1.5 1.3 3.5 1.3 5 0"/>',
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10v4M18 10v4"/>',
    receipt: '<path d="M5 3v18l2.5-1.5L10 21l2-1.5L14 21l2.5-1.5L19 21V3l-2.5 1.5L14 3l-2 1.5L10 3 7.5 4.5z"/><path d="M9 9h6M9 13h6"/>',
    trend: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
    alertCircle: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    xCircle: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
    arrowDown: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/>',
    truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54z"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M11 8v8M15 8v8M18 8v8"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
    sparkles: '<path d="M12 3l1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2z"/><path d="M19 17v4M17 19h4"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5"/>',
  };
  const icon = (name, cls = '') =>
    `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

  // ---------- safe HTML ----------
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Tagged template: html`<b>${userText}</b>` escapes every value unless wrapped in raw()
  const RAW = Symbol('raw');
  const raw = (s) => ({ [RAW]: true, s: String(s) });
  const html = (strings, ...values) => strings.reduce((out, s, i) => {
    if (i >= values.length) return out + s;
    const v = values[i];
    const part = Array.isArray(v) ? v.map((x) => (x && x[RAW] ? x.s : esc(x))).join('') : v && v[RAW] ? v.s : esc(v);
    return out + s + part;
  }, '');
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // ---------- API ----------
  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status === 401 && location.pathname !== '/login.html') {
      location.href = `/login.html?next=${encodeURIComponent(location.pathname)}`;
      throw new Error('Please log in.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // ---------- formatting ----------
  const nf0 = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });
  const nf2 = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const fmt = {
    money: (n) => `Rs ${nf0.format(Math.round(Number(n) || 0))}`,
    money2: (n) => `Rs ${nf2.format(Number(n) || 0)}`,
    compactMoney(n) {
      const v = Number(n) || 0;
      if (Math.abs(v) >= 1e6) return `Rs ${(v / 1e6).toFixed(v >= 1e7 ? 1 : 2)}M`;
      if (Math.abs(v) >= 1e3) return `Rs ${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)}k`;
      return `Rs ${nf0.format(v)}`;
    },
    num: (n) => nf2.format(Number(n) || 0),
    int: (n) => nf0.format(Number(n) || 0),
    pct: (n, d = 1) => `${(Number(n) || 0).toFixed(d)}%`,
    // base units -> friendly: 12500 g -> 12.5 kg
    qty(v, unit) {
      const n = Number(v) || 0;
      if (unit === 'g') return n >= 1000 ? `${nf2.format(n / 1000)} kg` : `${nf2.format(n)} g`;
      if (unit === 'ml') return n >= 1000 ? `${nf2.format(n / 1000)} L` : `${nf2.format(n)} ml`;
      return `${nf2.format(n)} pc`;
    },
    date(s) {
      if (!s) return '—';
      const d = new Date(String(s).replace(' ', 'T'));
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    },
    dayShort(s) {
      const d = new Date(`${s}T00:00:00`);
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    },
    dateTime(s) {
      if (!s) return '—';
      const d = new Date(String(s).replace(' ', 'T'));
      return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    },
    ago(s) {
      if (!s) return 'never';
      const sec = (Date.now() - new Date(String(s).replace(' ', 'T')).getTime()) / 1000;
      if (sec < 60) return 'just now';
      if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
      if (sec < 86400) return `${Math.floor(sec / 3600)} h ago`;
      if (sec < 86400 * 30) return `${Math.floor(sec / 86400)} days ago`;
      return fmt.date(s);
    },
    initials: (name) => String(name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase(),
  };

  // % change badge: up is good unless invert
  function delta(now, before, { invert = false } = {}) {
    if (!before) return now ? '<span class="delta up">new</span>' : '<span class="delta flat">—</span>';
    const p = ((now - before) / Math.abs(before)) * 100;
    if (Math.abs(p) < 0.5) return '<span class="delta flat">0%</span>';
    const good = invert ? p < 0 : p > 0;
    return `<span class="delta ${good ? 'up' : 'down'}">${icon(p > 0 ? 'arrowUp' : 'arrowDown')}${Math.abs(p).toFixed(1)}%</span>`;
  }

  // ---------- toast ----------
  function toast(message, type = 'good') {
    let box = $('.toasts');
    if (!box) {
      box = document.createElement('div');
      box.className = 'toasts';
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      document.body.append(box);
    }
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = html`${raw(icon(type === 'bad' ? 'xCircle' : 'checkCircle'))}<span>${message}</span>`;
    box.append(t);
    setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 220); }, type === 'bad' ? 5000 : 3000);
  }

  // ---------- modal ----------
  // modal({ title, subtitle, body: htmlString, submitText, danger, onSubmit(form) }) -> Promise
  function modal({ title, subtitle = '', body = '', submitText = 'Save', cancelText = 'Cancel', danger = false, wide = false, width = null, onSubmit }) {
    return new Promise((resolve) => {
      const lastFocus = document.activeElement;
      const back = document.createElement('div');
      back.className = 'modal-backdrop';
      back.innerHTML = html`
        <form class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" novalidate ${raw(width || wide ? `style="width:min(${width || 720}px,100%)"` : '')}>
          <div class="modal-head">
            <div><h2 id="modal-title">${title}</h2>${raw(subtitle ? html`<p>${subtitle}</p>` : '')}</div>
            <button type="button" class="btn btn-ghost btn-icon btn-sm" data-close aria-label="Close">${raw(icon('x'))}</button>
          </div>
          <div class="modal-body">${raw(body)}<div class="form-error" hidden>${raw(icon('alertCircle'))}<span></span></div></div>
          <div class="modal-foot">
            <button type="button" class="btn" data-close>${cancelText}</button>
            <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${submitText}</button>
          </div>
        </form>`;
      document.body.append(back);
      const form = $('form', back);
      const errBox = $('.form-error', back);
      const close = (value) => {
        back.remove();
        document.removeEventListener('keydown', onKey);
        if (lastFocus) lastFocus.focus();
        resolve(value);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') close(null);
        if (e.key === 'Tab') { // keep focus inside the dialog
          const f = $$('input, select, textarea, button', form).filter((x) => !x.disabled && x.offsetParent);
          if (!f.length) return;
          if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        }
      };
      document.addEventListener('keydown', onKey);
      back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
      $$('[data-close]', back).forEach((b) => b.addEventListener('click', () => close(null)));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const submit = $('button[type="submit"]', form);
        errBox.hidden = true;
        submit.classList.add('loading');
        try {
          const value = onSubmit ? await onSubmit(form) : true;
          close(value === undefined ? true : value);
        } catch (err) {
          $('span', errBox).textContent = err.message;
          errBox.hidden = false;
        } finally {
          submit.classList.remove('loading');
        }
      });
      const first = $('input:not([type=hidden]), select, textarea', form) || $('button[type="submit"]', form);
      setTimeout(() => first.focus(), 30);
    });
  }
  const confirm = (title, message, { confirmText = 'Confirm', danger = false } = {}) =>
    modal({ title, body: html`<p>${message}</p>`, submitText: confirmText, danger });

  // ---------- bar chart ----------
  // One bar series (hover tooltip; "muted" bars drawn lighter; negative values go below zero)
  // plus an optional line series drawn on top (e.g. forecast). With a line a legend is shown.
  //   barChart(el, [{label, short, value, muted}], { line: { label, values: [..] }, axis: 'money' | 'number' })
  function barChart(el, data, { height = 240, format = fmt.money, label = 'Sales', sub, line = null, axis = 'money', barLabel } = {}) {
    const w = Math.max(320, el.clientWidth || 600);
    const pad = { t: line ? 30 : 12, r: 8, b: 26, l: 56 };
    const innerW = w - pad.l - pad.r;
    const innerH = height - pad.t - pad.b;
    const lineVals = line ? line.values.filter((v) => v !== null && v !== undefined) : [];
    const max = Math.max(1, ...data.map((d) => d.value), ...lineVals);
    const minRaw = Math.min(0, ...data.map((d) => d.value));
    const step = niceStep((max - minRaw) / 4);
    const top = Math.ceil(max / step) * step;
    const bottom = minRaw < 0 ? Math.floor(minRaw / step) * step : 0;
    const y = (v) => pad.t + innerH - ((v - bottom) / (top - bottom)) * innerH;
    const slot = innerW / data.length;
    const bw = Math.min(36, slot * 0.62);
    const tick = (v) => (axis === 'money' ? fmt.compactMoney(v).replace('Rs ', '') : fmt.num(Math.round(v * 10) / 10));
    const name = barLabel || label;
    let svg = `<svg viewBox="0 0 ${w} ${height}" role="img" aria-label="${esc(label)} chart">`;
    for (let v = bottom; v <= top + 1e-9; v += step) {
      svg += `<line class="grid-line${Math.abs(v) < 1e-9 && bottom < 0 ? ' zero' : ''}" x1="${pad.l}" x2="${w - pad.r}" y1="${y(v)}" y2="${y(v)}"/>`;
      svg += `<text class="axis-label" x="${pad.l - 10}" y="${y(v) + 4}" text-anchor="end">${esc(tick(v))}</text>`;
    }
    data.forEach((d, i) => {
      const x = pad.l + slot * i + (slot - bw) / 2;
      const y0 = y(0);
      const y1 = y(d.value);
      const h = Math.abs(y0 - y1);
      const r = Math.min(4, h / 2, bw / 2);
      if (h > 0.5) {
        // rounded data end, square end on the zero line
        svg += d.value >= 0
          ? `<path class="bar-mark${d.muted ? ' today' : ''}" data-i="${i}" d="M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + bw - r} Q${x + bw},${y1} ${x + bw},${y1 + r} V${y0} Z"/>`
          : `<path class="bar-mark neg${d.muted ? ' today' : ''}" data-i="${i}" d="M${x},${y0} V${y1 - r} Q${x},${y1} ${x + r},${y1} H${x + bw - r} Q${x + bw},${y1} ${x + bw},${y1 - r} V${y0} Z"/>`;
      }
      const every = slot < 30 ? 3 : slot < 48 ? 2 : 1;   // thin out labels when bars are narrow
      if ((data.length - 1 - i) % every === 0) {
        svg += `<text class="axis-label" x="${x + bw / 2}" y="${height - 6}" text-anchor="middle">${esc(d.short || d.label)}</text>`;
      }
    });
    if (line) {
      const pts = line.values.map((v, i) => (v === null || v === undefined ? null : [pad.l + slot * i + slot / 2, y(v)]));
      let dpath = '';
      pts.forEach((p, i) => { if (p) dpath += `${dpath && pts[i - 1] ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)} `; });
      svg += `<path class="line-mark" d="${dpath}"/>`;
      pts.forEach((p, i) => { if (p) svg += `<circle class="line-dot" data-i="${i}" cx="${p[0]}" cy="${p[1]}" r="3"/>`; });
      // legend, so identity is never shown by colour alone
      const gap = 40 + name.length * 6.5;
      svg += `<g transform="translate(${pad.l},12)"><rect class="bar-mark" x="0" y="-8" width="12" height="10" rx="2"/><text class="axis-label" x="18" y="1">${esc(name)}</text>`
        + `<line class="line-mark" x1="${gap}" x2="${gap + 18}" y1="-3" y2="-3"/><text class="axis-label" x="${gap + 24}" y="1">${esc(line.label)}</text></g>`;
    }
    data.forEach((d, i) => { svg += `<rect class="hit" data-i="${i}" x="${pad.l + slot * i}" y="${pad.t}" width="${slot}" height="${innerH}"/>`; });
    svg += '</svg>';
    el.classList.add('chart');
    el.innerHTML = svg + '<div class="tooltip" hidden></div>';
    const tip = $('.tooltip', el);
    const marks = $$('.bar-mark[data-i]', el);
    $$('.hit', el).forEach((hit) => {
      const i = Number(hit.dataset.i);
      const show = () => {
        const d = data[i];
        marks.forEach((m) => m.classList.toggle('dim', Number(m.dataset.i) !== i));
        const lv = line ? line.values[i] : null;
        tip.innerHTML = html`<div class="t-title">${d.label}</div><div class="t-row"><span>${name}</span><strong>${format(d.value)}</strong></div>`
          + (line && lv !== null && lv !== undefined ? html`<div class="t-row"><span>${line.label}</span><strong>${(line.format || format)(lv)}</strong></div>` : '')
          + (sub ? html`<div class="t-row"><span>${sub.label}</span><strong>${sub.format(d)}</strong></div>` : '');
        const scale = el.clientWidth / w;
        tip.style.left = `${(pad.l + slot * i + slot / 2) * scale}px`;
        tip.style.top = `${Math.min(y(Math.max(d.value, 0, lv || 0)), y(0) - 20) * scale}px`;
        tip.hidden = false;
      };
      hit.addEventListener('mouseenter', show);
      hit.addEventListener('focus', show);
      hit.addEventListener('mouseleave', () => { tip.hidden = true; marks.forEach((m) => m.classList.remove('dim')); });
    });
  }
  function niceStep(raw) {
    const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  // ---------- CSV export (opens in Excel) ----------
  // csv('sales.csv', rows, [['Product', (r) => r.name], ['Revenue', (r) => r.revenue]])
  function csv(filename, rows, columns) {
    const cell = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      // quote cells with commas, quotes or line breaks; stop Excel running "=..." as a formula
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return /[",\r\n]/.test(safe) || safe !== s ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const text = [columns.map((c) => cell(c[0])).join(','), ...rows.map((r) => columns.map((c) => cell(c[1](r))).join(','))].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })); // BOM so Excel reads UTF-8
    a.download = filename;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  // ---------- theme ----------
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };
  function applyTheme() {
    const t = store.get('gm-theme');
    if (t) document.documentElement.dataset.theme = t;
  }
  function isDark() {
    const t = document.documentElement.dataset.theme;
    return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function toggleTheme() {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    store.set('gm-theme', next);
  }
  applyTheme();

  return { icon, esc, html, raw, $, $$, api, fmt, delta, toast, modal, confirm, barChart, csv, isDark, toggleTheme, store };
})();
