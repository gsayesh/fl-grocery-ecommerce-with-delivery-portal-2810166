/* Notun Haat — small shared helpers for the three portals (formatting, icons, badges, toasts). */
(function () {
  'use strict';
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '৳' + Number(n || 0).toLocaleString('en-IN');
  const clock = at => new Date(at).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(' ', '\u00a0');
  const ago = at => { const m = Math.max(0, Math.round((Date.now() - new Date(at)) / 6e4)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.floor(m / 60) + ' h ago' : Math.floor(m / 1440) + ' d ago'; };
  const weekday = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short' });

  const P = d => '<path d="' + d + '"/>';
  const ICONS = {
    search: '<circle cx="11" cy="11" r="6.5"/>' + P('M16 16l4.5 4.5'), bag: P('M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 8z') + P('M9 8V6.5a3 3 0 0 1 6 0V8'),
    plus: P('M12 5v14M5 12h14'), minus: P('M5 12h14'), x: P('M6 6l12 12M18 6L6 18'), check: P('M5 12.5l4.5 4.5L19 7.5'),
    pin: P('M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z') + '<circle cx="12" cy="10.5" r="2.3"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/>' + P('M12 7.5V12l3 2'), phone: P('M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 6.2 2 2 0 0 1 6.5 4z'),
    nav: P('M20 4L4 10.5l6.5 3 3 6.5L20 4z'), card: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/>' + P('M3 10h18M7 15h3'),
    wallet: P('M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3') + '<rect x="4" y="8" width="16" height="11" rx="2.5"/>' + P('M15.5 13.5h1.5'),
    cash: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.6"/>' + P('M6.5 10v4M17.5 10v4'),
    bike: '<circle cx="6" cy="16.5" r="3.2"/><circle cx="18" cy="16.5" r="3.2"/>' + P('M6 16.5l4-7h5l3 7M10 9.5L8.5 7H6.5M15 9.5l-3.5 7'),
    box: P('M4 8l8-4 8 4v8l-8 4-8-4V8z') + P('M4 8l8 4 8-4M12 12v8'), chart: P('M5 19V10M10 19V5M15 19v-6M20 19V8'),
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    list: P('M8 7h12M8 12h12M8 17h12M4 7h.5M4 12h.5M4 17h.5'), users: '<circle cx="9" cy="9" r="3.2"/>' + P('M3.5 19a5.5 5.5 0 0 1 11 0') + '<circle cx="17" cy="10" r="2.4"/>' + P('M16 14.6a4.3 4.3 0 0 1 4.5 4.4'),
    arrow: P('M5 12h14M13 6l6 6-6 6'), chev: P('M9 6l6 6-6 6'), edit: P('M5 19h3.5L19 8.5 15.5 5 5 15.5V19z'), trash: P('M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12'),
    store: P('M4 10l1.5-5h13L20 10M5 10v9h14v-9M9.5 19v-5h5v5') + P('M4 10a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 10'),
    truck: P('M3 6.5h10.5v9H3zM13.5 10h4l3 3v2.5h-7') + '<circle cx="7.5" cy="17" r="1.9"/><circle cx="17" cy="17" r="1.9"/>', leaf: P('M5 19c0-8 5-13 14-14-1 9-6 14-14 14zM5 19l7-7'),
    shield: P('M12 3.5l7 2.5v5.5c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6l7-2.500z') + P('M9 12l2.2 2.200L15.5 10'), bolt: P('M13 3L5 13.500h6L10 21l8.5-11h-6L13 3z'),
  };
  const icon = (name, size) => '<svg class="ic" width="' + (size || 20) + '" height="' + (size || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';

  const STATUS = { placed: ['New', 'new'], assigned: ['Rider assigned', 'assigned'], accepted: ['Accepted', 'assigned'], picked_up: ['Picked up', 'moving'], on_the_way: ['On the way', 'moving'], delivered: ['Delivered', 'done'], cancelled: ['Cancelled', 'off'] };
  const METHOD = { card: ['Card', 'SSLCommerz', 'card'], bkash: ['bKash', 'Wallet', 'wallet'], nagad: ['Nagad', 'Wallet', 'wallet'], cod: ['Cash on delivery', 'COD', 'cash'] };
  const PAY = { pending: ['Awaiting payment', 'warn'], paid: ['Paid', 'ok'], cod_due: ['Collect cash', 'warn'], cod_collected: ['Cash collected', 'ok'], refunded: ['Refunded', 'off'], cancelled: ['—', 'off'] };
  const statusBadge = s => '<span class="badge st-' + (STATUS[s] || ['', ''])[1] + '"><i></i>' + (STATUS[s] || [s])[0] + '</span>';
  const methodChip = m => '<span class="method m-' + m + '">' + icon(METHOD[m][2], 15) + METHOD[m][0] + '</span>';
  const payBadge = p => '<span class="pay pay-' + PAY[p.status][1] + '">' + PAY[p.status][0] + '</span>';
  const thumb = (p, cls) => '<span class="thumb ' + (cls || '') + (p.fit === 'contain' ? ' is-cut' : '') + '"><img src="' + esc(p.img) + '" alt="" loading="lazy"></span>';

  let toastTimer;
  function toast(msg, kind) {
    let t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.className = 'toast show ' + (kind || ''); t.innerHTML = (kind === 'err' ? icon('x', 16) : icon('check', 16)) + '<span>' + esc(msg) + '</span>';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast'; }, 2600);
  }
  /* vertical bar chart as inline SVG; `rows` = [{label, value}], the last bar is highlighted */
  function bars(rows, opt) {
    opt = Object.assign({ w: 560, h: 200, fmt: money }, opt);
    const max = Math.max(1, ...rows.map(r => r.value)), bw = opt.w / rows.length, ph = opt.h - 46;
    return '<svg class="bars" viewBox="0 0 ' + opt.w + ' ' + opt.h + '" role="img" aria-label="' + esc(opt.label || 'Chart') + '">' +
      [0.5, 1].map(k => '<line x1="0" x2="' + opt.w + '" y1="' + (22 + ph * (1 - k)) + '" y2="' + (22 + ph * (1 - k)) + '" class="grid"/>').join('') +
      rows.map((r, i) => { const bh = Math.max(3, ph * r.value / max), x = i * bw + bw * 0.24, y = 22 + ph - bh, last = i === rows.length - 1;
        return '<rect class="bar' + (last ? ' now' : '') + '" x="' + x + '" y="' + y + '" width="' + bw * 0.52 + '" height="' + bh + '" rx="6"/>' +
          '<text class="val" x="' + (i * bw + bw / 2) + '" y="' + (y - 7) + '">' + (r.value ? opt.fmt(r.value) : '') + '</text>' +
          '<text class="lab' + (last ? ' now' : '') + '" x="' + (i * bw + bw / 2) + '" y="' + (opt.h - 6) + '">' + esc(r.label) + '</text>'; }).join('') + '</svg>';
  }
  window.UI = { $, $$, esc, money, clock, ago, weekday, icon, statusBadge, methodChip, payBadge, thumb, toast, bars, STATUS, METHOD, PAY };
})();
