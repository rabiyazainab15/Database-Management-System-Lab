// Builds the app shell (sidebar, top bar, user menu) around each page's <main>.
// A page calls  GM.layout.init({ title, crumb })  and gets back the logged-in user.
/* global GM */
GM.layout = (() => {
  const { icon, html, raw, $, api, fmt, modal, toast } = GM;

  // Menu. "perm" = the permission needed to see the link. New phases add items here.
  const NAV = [
    { label: 'Overview', items: [
      { href: '/dashboard.html', text: 'Dashboard', icon: 'dashboard', perm: 'dashboard.view' },
      { href: '/alerts.html', text: 'Alerts', icon: 'alert', perm: 'alerts.view', badge: 'alerts' },
    ] },
    { label: 'Sales', items: [
      { href: '/pos.html', text: 'Billing', icon: 'scan', perm: 'pos.sell' },
      { href: '/bills.html', text: 'Bills & returns', icon: 'receipt', perm: 'pos.sell', also: ['/receipt.html'] },
      { href: '/customers.html', text: 'Customers', icon: 'users', perm: 'customers.manage', also: ['/customer.html'] },
    ] },
    { label: 'Catalog', items: [
      { href: '/products.html', text: 'Products', icon: 'box', perm: 'products.view', also: ['/product.html'] },
      { href: '/categories.html', text: 'Categories & tax', icon: 'filter', perm: 'categories.edit' },
      { href: '/promotions.html', text: 'Promotions', icon: 'sparkles', perm: 'promotions.edit' },
    ] },
    { label: 'Inventory', items: [
      { href: '/stock.html', text: 'Stock', icon: 'layers', perm: 'inventory.view' },
      { href: '/stock-counts.html', text: 'Stock counts', icon: 'check', perm: 'stockcount.manage' },
    ] },
    { label: 'Purchasing', items: [
      { href: '/suppliers.html', text: 'Suppliers', icon: 'truck', perm: 'suppliers.manage', also: ['/supplier.html'] },
      { href: '/purchase-orders.html', text: 'Purchase orders', icon: 'receipt', perm: 'purchasing.manage', also: ['/purchase-order.html'] },
    ] },
    { label: 'Finance', items: [
      { href: '/finance.html', text: 'Cash book & expenses', icon: 'cash', perm: 'finance.view' },
    ] },
    { label: 'Insights', items: [
      { href: '/reports.html', text: 'Reports', icon: 'trend', perm: 'reports.view' },
      { href: '/smart.html', text: 'Smart insights', icon: 'sparkles', perm: 'reports.view' },
    ] },
    { label: 'Administration', items: [
      { href: '/staff.html', text: 'Staff', icon: 'users', perm: 'users.manage' },
      { href: '/roles.html', text: 'Roles & permissions', icon: 'shield', perm: 'permissions.manage' },
      { href: '/activity.html', text: 'Activity log', icon: 'activity', perm: 'activity.view' },
      { href: '/settings.html', text: 'Settings', icon: 'settings', perm: 'settings.manage' },
    ] },
  ];

  let me = null;

  async function init({ title, crumb = 'Grocery Mart' } = {}) {
    me = await api('/auth/me');
    const perms = new Set(me.permissions);
    const main = $('main');
    const app = document.createElement('div');
    app.className = 'app';
    const navHtml = NAV.map((g) => {
      const items = g.items.filter((i) => perms.has(i.perm));
      if (!items.length) return '';
      return html`<div class="nav-group"><div class="nav-label">${g.label}</div>${raw(items.map((i) => html`
        <a class="nav-link" href="${i.href}" ${raw(location.pathname === i.href || (i.also || []).includes(location.pathname) ? 'aria-current="page"' : '')}>
          ${raw(icon(i.icon))}<span>${i.text}</span>${raw(i.badge ? `<span class="nav-badge" data-badge="${i.badge}" hidden></span>` : '')}</a>`).join(''))}</div>`;
    }).join('');

    app.innerHTML = html`
      <aside class="sidebar" aria-label="Main menu">
        <div class="brand">
          <div class="brand-mark">${raw(icon('logo'))}</div>
          <div><div class="brand-name">Grocery Mart</div><div class="brand-sub">Management System</div></div>
        </div>
        <nav class="nav">${raw(navHtml)}</nav>
        <div class="sidebar-user">
          <div class="avatar">${fmt.initials(me.fullName)}</div>
          <div class="who"><div class="name">${me.fullName}</div><div class="role">${me.role}</div></div>
          <button class="btn btn-ghost btn-icon btn-sm" id="user-menu-btn" aria-label="Account menu" aria-haspopup="menu">${raw(icon('chevronDown'))}</button>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <button class="btn btn-ghost btn-icon menu-toggle" id="menu-toggle" aria-label="Open menu">${raw(icon('menu'))}</button>
          <div class="crumbs"><span>${crumb}</span>${raw(icon('chevronRight', 'muted'))}<strong>${title}</strong></div>
          <div class="spacer"></div>
          <span class="clock" id="clock"></span>
          <button class="btn btn-ghost btn-icon" id="theme-btn" aria-label="Switch light or dark theme"></button>
        </header>
        <div class="content"></div>
      </div>`;
    $('.content', app).append(main);
    document.body.prepend(app);
    document.title = `${title} · Grocery Mart`;

    // theme button
    const themeBtn = $('#theme-btn');
    const paintTheme = () => { themeBtn.innerHTML = icon(GM.isDark() ? 'sun' : 'moon'); };
    paintTheme();
    themeBtn.addEventListener('click', () => { GM.toggleTheme(); paintTheme(); document.dispatchEvent(new Event('themechange')); });

    // live clock
    const tick = () => {
      $('#clock').textContent = new Date().toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    };
    tick();
    setInterval(tick, 30000);

    // mobile menu
    $('#menu-toggle').addEventListener('click', () => app.classList.toggle('nav-open'));
    document.addEventListener('click', (e) => {
      if (app.classList.contains('nav-open') && !e.target.closest('.sidebar, #menu-toggle')) app.classList.remove('nav-open');
    });

    // top bar border when scrolled
    addEventListener('scroll', () => $('.topbar').classList.toggle('scrolled', scrollY > 4), { passive: true });

    $('#user-menu-btn').addEventListener('click', openUserMenu);

    // red badge with the number of alerts that need someone (out of stock, expired, overdue, to review)
    const badge = $('[data-badge="alerts"]');
    if (badge) {
      api('/alerts/count').then((c) => { if (c.total > 0) { badge.textContent = c.total > 99 ? '99+' : c.total; badge.hidden = false; } }).catch(() => {});
    }

    if (new URLSearchParams(location.search).get('denied')) {
      toast('Your role cannot open that page.', 'bad');
      history.replaceState(null, '', location.pathname);
    }
    return me;
  }

  function openUserMenu(e) {
    e.stopPropagation();
    const existing = $('.menu');
    if (existing) { existing.remove(); return; }
    const btn = e.currentTarget;
    const r = btn.getBoundingClientRect();
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = html`
      <div class="menu-head"><div class="cell-main">${me.fullName}</div><div class="cell-sub">@${me.username} · ${me.role}</div></div>
      <hr>
      <button role="menuitem" data-act="password">${raw(icon('key'))}Change password</button>
      <button role="menuitem" data-act="logout">${raw(icon('logout'))}Log out</button>`;
    document.body.append(menu);
    menu.style.left = `${Math.max(8, r.left - 4)}px`;
    menu.style.top = `${r.top - menu.offsetHeight - 8}px`;
    const close = () => { menu.remove(); document.removeEventListener('click', close); };
    setTimeout(() => document.addEventListener('click', close), 0);
    menu.addEventListener('click', async (ev) => {
      const act = ev.target.closest('button')?.dataset.act;
      if (act === 'logout') {
        await api('/auth/logout', { method: 'POST' });
        location.href = '/login.html';
      }
      if (act === 'password') changePassword();
    });
    $('button', menu).focus();
  }

  function changePassword() {
    modal({
      title: 'Change password',
      subtitle: 'At least 8 characters, with a letter and a number.',
      submitText: 'Change password',
      body: `
        <div class="field"><label for="cp-cur">Current password</label><input class="input" id="cp-cur" name="current" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="cp-new">New password</label><input class="input" id="cp-new" name="next" type="password" autocomplete="new-password" required></div>
        <div class="field"><label for="cp-rep">Repeat new password</label><input class="input" id="cp-rep" name="repeat" type="password" autocomplete="new-password" required></div>`,
      async onSubmit(form) {
        if (form.next.value !== form.repeat.value) throw new Error('The new passwords do not match.');
        await api('/auth/change-password', { method: 'POST', body: { currentPassword: form.current.value, newPassword: form.next.value } });
        toast('Password changed.');
      },
    });
  }

  const user = () => me;
  const can = (code) => !!me && me.permissions.includes(code);
  return { init, user, can };
})();
