/* Notun Haat — rider portal (mobile first): assigned deliveries, one-tap status updates, door code, COD cash and earnings. */
(async function () {
  'use strict';
  const { $, $$, esc, money, clock, weekday, icon, statusBadge, toast, bars, METHOD } = UI;
  await Api.ready;
  const NEXT = { assigned: ['accepted', 'Accept delivery'], accepted: ['picked_up', 'Picked up from the store'], picked_up: ['on_the_way', 'Start delivery'], on_the_way: ['delivered', 'Deliver order'] };
  const PROG = ['accepted', 'picked_up', 'on_the_way', 'delivered'], PLAB = ['Accepted', 'Picked up', 'On the way', 'Delivered'];
  let tab = 'jobs', D = { active: [], done: [], earn: null }, open = null, ticks = {};
  const meNow = () => Api.me('rider');
  const collect = o => (o.payment.method === 'cod' ? '<div class="collect">' + icon('cash', 18) + '<span class="grow" style="margin-left:8px">Collect cash at the door</span><b>' + money(o.total) + '</b></div>' : '<div class="collect paid">' + icon('check', 18) + '<span class="grow" style="margin-left:8px">Paid online · ' + METHOD[o.payment.method][0] + '</span><b>' + money(o.total) + '</b></div>');

  function renderHead() {
    const me = meNow(), riders = window.NH_SEED.users.filter(u => u.role === 'rider');
    $('#head').innerHTML = '<div class="row between"><span class="avail"><button class="switch' + (me.availability !== 'offline' ? ' on' : '') + '" id="avail" aria-label="Available for deliveries"></button>' + (me.availability !== 'offline' ? 'Available' : 'Offline') + '</span>' +
      '<label><span class="sr">Signed in as</span><select class="who2" id="who">' + riders.map(r => '<option value="' + r.id + '"' + (r.id === me.id ? ' selected' : '') + '>' + esc(r.name) + '</option>').join('') + '</select></label></div>' +
      '<div class="hi" style="margin-top:18px">Hello, ' + esc(me.name.split(' ')[0]) + '</div><p>' + esc(me.vehicle) + ' · ' + esc(me.zone) + ' zone</p>';
    $('#tabs').innerHTML = [['jobs', 'Deliveries', 'bike'], ['earn', 'Earnings', 'chart']].map(t => '<button class="' + (tab === t[0] ? 'on' : '') + '" data-tab="' + t[0] + '">' + icon(t[2], 22) + t[1] + '</button>').join('');
  }
  function renderView() {
    const e = D.earn; if (!e) return;
    $('#view').innerHTML = '<div class="stats3"><div><b>' + D.active.length + '</b><span>To deliver</span></div><div><b>' + e.today.deliveries + '</b><span>Done today</span></div><div><b>' + money(e.cash_in_hand) + '</b><span>Cash in hand</span></div></div>' +
      (tab === 'jobs'
        ? '<div class="pad"><div class="cap"><span>Assigned to you</span><span>' + D.active.length + '</span></div>' + (D.active.map(o => '<button class="job" data-open="' + o.code + '"><div class="row between"><span class="strong">' + o.code + '</span>' + statusBadge(o.status) + '</div><div class="addr">' + esc(o.address.line) + '</div><div class="small muted">' + esc(o.address.area) + ' · ' + esc(o.customer.name) + '</div>' +
            '<div class="meta"><span>' + icon('clock', 16) + esc(o.slot) + '</span><span>' + icon('box', 16) + o.items.reduce((a, i) => a + i.qty, 0) + ' items</span></div>' + collect(o) + '</button>').join('') || '<div class="job" style="text-align:center;color:var(--muted)">No deliveries right now.<br>New orders appear here as soon as the store assigns them.</div>') +
          '<div class="cap" style="margin-top:22px"><span>Delivered</span><span>' + D.done.length + '</span></div>' + D.done.slice(0, 6).map(o => '<div class="job done"><span class="ok">' + icon('check', 18) + '</span><div class="grow"><div class="strong">' + o.code + ' · ' + esc(o.address.line) + '</div><div class="small muted">' + clock(o.timeline[o.timeline.length - 1].at) + ' · ' + METHOD[o.payment.method][0] + '</div></div><span class="strong" style="color:var(--leaf)">+' + money(o.rider_fee + o.tip) + '</span></div>').join('') + '</div>'
        : '<div class="pad"><div class="earn"><div class="t">Earned today</div><div class="v">' + money(e.today.total) + '</div><div class="split"><div><b>' + e.today.deliveries + '</b><span>Deliveries</span></div><div><b>' + money(e.today.fees) + '</b><span>Delivery fees</span></div><div><b>' + money(e.today.tips) + '</b><span>Tips</span></div></div></div>' +
          '<div class="job" style="margin-top:12px"><div class="row between"><span class="strong">This week</span><span class="strong">' + money(e.week_total) + '</span></div><div style="margin-top:8px">' + bars(e.week.map((d, i) => ({ label: i === 6 ? 'Today' : weekday(d.date), value: d.total })), { w: 360, h: 170, label: 'Earnings per day' }) + '</div></div>' +
          '<div class="cashbox"><span class="n">' + icon('cash', 22) + '</span><div class="grow"><span class="small">Cash to hand in at the store</span><b>' + money(e.cash_in_hand) + '</b></div></div>' +
          '<div class="cap" style="margin-top:22px"><span>Payout history</span></div>' + e.payouts.map(p => '<div class="job done"><span class="ok">' + icon('wallet', 18) + '</span><div class="grow"><div class="strong">' + esc(p.ref) + '</div><div class="small muted">' + new Date(p.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' · weekly payout</div></div><span class="strong">' + money(p.amount) + '</span></div>').join('') + '</div>');
  }
  /* a drawn route sketch: store pin to customer pin (decorative, no map service needed) */
  const MAP = '<svg viewBox="0 0 430 250" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="430" height="250" fill="#efe6d8"/><path d="M-10 60h460M-10 150h460M-10 215h460M70-10v270M190-10v270M320-10v270" stroke="#fff" stroke-width="16"/><path d="M-10 105h460M130-10v270M255-10v270M385-10v270" stroke="#fff" stroke-width="7"/>' +
    '<path d="M0 235c60-30 110-8 170-26s110-66 260-52v110H0z" fill="#cfe3ee"/><rect x="204" y="74" width="40" height="24" rx="5" fill="#dfe9d2"/><rect x="88" y="165" width="32" height="38" rx="5" fill="#dfe9d2"/><rect x="268" y="74" width="38" height="24" rx="5" fill="#e6dccb"/>' +
    '<path class="route" d="M70 195V150h120V60h130v72" fill="none" stroke="#e23d28" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="70" cy="195" r="13" fill="#2a131b"/><circle cx="70" cy="195" r="5" fill="#fff"/>' +
    '<g transform="translate(320 134)"><path d="M0 4c-9-11-15-18-15-26a15 15 0 0 1 30 0c0 8-6 15-15 26z" fill="#e23d28"/><circle cy="-22" r="5.5" fill="#fff"/></g></svg>';
  function renderSheet() {
    const o = D.active.find(x => x.code === open) || D.done.find(x => x.code === open), sheet = $('#sheet');
    if (!o) { sheet.classList.remove('open'); $('#cta').innerHTML = ''; return; }
    const pos = PROG.indexOf(o.status), nx = NEXT[o.status];
    sheet.innerHTML = '<div class="map">' + MAP + '<button class="iconbtn back" data-back aria-label="Back">' + icon('arrow') + '</button><span class="eta">' + (o.status === 'delivered' ? 'Delivered' : '1.8 km · about 9 min') + '</span></div>' +
      '<div class="detail"><div class="row between"><span class="strong">' + o.code + '</span>' + statusBadge(o.status) + '</div><h2>' + esc(o.address.line) + '</h2><p class="muted small">' + esc(o.address.area) + ' · ' + esc(o.slot) + '</p>' + (o.address.note ? '<p class="small" style="margin-top:8px;padding:8px 11px;border-radius:10px;background:var(--tile)">“' + esc(o.address.note) + '”</p>' : '') +
      '<div class="prog">' + PROG.map((s, i) => '<i class="' + (i <= pos ? 'on' : '') + '"></i>').join('') + '</div><div class="proglab">' + PLAB.map((l, i) => '<span class="' + (i <= pos ? 'on' : '') + '">' + l + '</span>').join('') + '</div>' +
      '<div class="ridercard"><span class="av">' + esc(o.customer.name.split(' ').map(w => w[0]).join('')) + '</span><div class="grow"><div class="strong">' + esc(o.customer.name) + '</div><div class="small muted">' + esc(o.customer.phone) + '</div></div></div>' +
      '<div class="acts"><a class="btn dark" href="tel:' + esc(o.customer.phone) + '">' + icon('phone', 17) + 'Call</a><a class="btn ghost" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(o.address.line + ', ' + o.address.area) + '">' + icon('nav', 17) + 'Navigate</a></div>' + collect(o) + '</div>' +
      '<div class="pad"><div class="cap"><span>Items to carry</span><span>' + o.items.reduce((a, i) => a + i.qty, 0) + '</span></div><div class="job" style="padding:8px 16px">' + o.items.map((i, k) => '<label class="check"><input type="checkbox" data-tick="' + o.code + ':' + k + '"' + (ticks[o.code + ':' + k] || pos >= 1 ? ' checked' : '') + '><span class="cb">' + icon('check', 15) + '</span><span class="grow">' + esc(i.name) + ' <span class="muted">· ' + esc(i.unit) + '</span></span><b>× ' + i.qty + '</b></label>').join('') + '</div></div>';
    $('#cta').innerHTML = nx ? '<button class="btn lg block" data-next="' + nx[0] + '">' + nx[1] + ' ' + icon('arrow', 18) + '</button>' : '<button class="btn lg block ghost" data-back style="background:#fff">Back to deliveries</button>';
    sheet.classList.add('open');
  }
  function askDeliver(o) {
    const cod = o.payment.method === 'cod';
    $('#confirmSheet').innerHTML = '<form class="gateway" id="dform"><h2>Confirm delivery</h2><p class="muted small" style="margin-top:4px">Ask ' + esc(o.customer.name.split(' ')[0]) + ' for the 4-digit delivery code.</p><div class="otpin">' + [0, 1, 2, 3].map(i => '<input inputmode="numeric" maxlength="1" aria-label="Digit ' + (i + 1) + '" required>').join('') + '</div>' +
      (cod ? '<label class="check" style="text-align:left;border:0;padding:12px 14px;border-radius:12px;background:var(--turmeric-soft)"><input type="checkbox" id="cash" required><span class="cb wh">' + icon('check', 15) + '</span><span class="grow" style="text-decoration:none;color:var(--ink)">I collected <b>' + money(o.total) + '</b> in cash</span></label>' : '<p class="pay pay-ok" style="font-size:14px">Paid online · nothing to collect</p>') +
      '<button class="btn lg block" style="margin-top:16px">Mark as delivered</button><button type="button" class="btn ghost block" data-cancel style="margin-top:8px">Not yet</button></form>';
    $('#confirm').classList.add('open');
    const boxes = $$('.otpin input'); boxes[0].focus();
    boxes.forEach((b, i) => b.addEventListener('input', () => { b.value = b.value.replace(/\D/g, ''); if (b.value && boxes[i + 1]) boxes[i + 1].focus(); }));
    $('#dform').addEventListener('submit', async e => {
      e.preventDefault();
      try { await Api.setStatus({ code: o.code, status: 'delivered', otp: boxes.map(b => b.value).join(''), cod_collected: cod ? o.total : undefined }); $('#confirm').classList.remove('open'); toast('Delivered. ' + money(o.rider_fee + o.tip) + ' added to your earnings.'); await load(); }
      catch (err) { toast(err.message, 'err'); boxes.forEach(b => { b.value = ''; }); boxes[0].focus(); }
    });
  }
  document.addEventListener('click', async e => {
    const t = s => e.target.closest(s);
    try {
      if (t('[data-tab]')) { tab = t('[data-tab]').dataset.tab; renderHead(); renderView(); scrollTo(0, 0); return; }
      if (t('[data-open]')) { open = t('[data-open]').dataset.open; renderSheet(); $('#sheet').scrollTop = 0; return; }
      if (t('[data-back]')) { open = null; renderSheet(); return; }
      if (t('[data-cancel]')) { $('#confirm').classList.remove('open'); return; }
      if (t('#avail')) { await Api.availability({ availability: meNow().availability === 'offline' ? 'available' : 'offline' }); return load(); }
      if (t('[data-next]')) {
        const o = D.active.find(x => x.code === open), s = t('[data-next]').dataset.next;
        if (s === 'delivered') return askDeliver(o);
        await Api.setStatus({ code: o.code, status: s }); toast(({ accepted: 'Accepted. Head to the store.', picked_up: 'Picked up. Check the items.', on_the_way: 'On the way. The customer can see it.' })[s]); return load();
      }
    } catch (err) { toast(err.message, 'err'); }
  });
  document.addEventListener('change', e => { if (e.target.id === 'who') { Api.asRider(+e.target.value); open = null; } if (e.target.dataset.tick) ticks[e.target.dataset.tick] = e.target.checked; });
  async function load() {
    const [d, earn] = await Promise.all([Api.deliveries(), Api.earnings()]);
    const known = D.active.map(o => o.code), had = !!D.earn;
    D = { active: d.active, done: d.done, earn };
    if (had && d.active.some(o => !known.includes(o.code) && o.status === 'assigned')) toast('New delivery assigned to you');
    renderHead(); renderView(); renderSheet();
  }
  Api.onChange(() => { if (!$('#confirm').classList.contains('open')) load(); });
  await load();
  window.Rider = { load };
})();
