/* Notun Haat — customer store: catalogue, basket, checkout (card / bKash / Nagad / cash on delivery) and live order tracking. */
(async function () {
  'use strict';
  const { $, $$, esc, money, clock, icon, statusBadge, methodChip, payBadge, thumb, toast, METHOD } = UI;
  await Api.ready;
  const me = Api.me('customer');
  let cat = { settings: {}, categories: [], products: [] }, filter = 'all', query = '', lang = 'en';
  let cart = {};
  try { cart = JSON.parse(localStorage.getItem('nh_cart')) || {}; } catch (e) { cart = {}; }
  const saveCart = () => localStorage.setItem('nh_cart', JSON.stringify(cart));
  const product = id => cat.products.find(p => p.id === +id);
  const lines = () => Object.keys(cart).map(id => ({ p: product(id), qty: cart[id] })).filter(l => l.p);
  const sums = () => { const subtotal = lines().reduce((a, l) => a + l.p.price * l.qty, 0), s = cat.settings; const fee = !subtotal || subtotal >= s.free_delivery_over ? 0 : s.delivery_fee; return { subtotal, fee, total: subtotal + fee, count: lines().reduce((a, l) => a + l.qty, 0) }; };
  const title = p => (lang === 'bn' && p.bn ? p.bn : p.name), sub = p => (lang === 'bn' ? p.name : p.bn);

  /* static icons in the markup */
  $$('[data-ic]').forEach(el => { el.innerHTML = icon(el.dataset.ic, el.classList.contains('n') ? 22 : 18); });
  $$('[data-ic-l]').forEach(el => { el.insertAdjacentHTML('afterbegin', icon(el.dataset.icL, 16)); });
  $('#searchIc').innerHTML = icon('search'); $('#cartIc').innerHTML = icon('bag');
  $('#loc').innerHTML = icon('pin', 18) + '<span>Deliver to<b>' + esc(me.address.line) + '</b></span>';

  /* ───── catalogue ───── */
  const stepper = (p, quiet) => '<span class="stepper' + (quiet ? ' quiet' : '') + '" data-id="' + p.id + '"><button data-act="dec" aria-label="Remove one ' + esc(p.name) + '">' + icon('minus', 16) + '</button><b>' + cart[p.id] + '</b><button data-act="inc" aria-label="Add one ' + esc(p.name) + '">' + icon('plus', 16) + '</button></span>';
  const buy = p => (p.stock <= 0 ? '<span class="muted small strong">Sold out</span>' : cart[p.id] ? stepper(p) : '<button class="add" data-act="add" data-id="' + p.id + '">' + icon('plus', 17) + 'Add</button>');
  function card(p) {
    const tag = p.stock > 0 && p.stock <= 6 ? '<span class="tag low">Only ' + p.stock + ' left</span>' : p.tag ? '<span class="tag">' + esc(p.tag) + '</span>' : '';
    return '<article class="card" data-card="' + p.id + '"><div class="pic' + (p.fit === 'contain' ? ' is-cut' : '') + '"><img src="' + esc(p.img) + '" alt="' + esc(p.name) + '" loading="lazy" width="360" height="310">' + tag + '</div>' +
      '<div class="info"><h3>' + esc(title(p)) + '</h3><div class="sub">' + esc(sub(p) || '') + '</div></div>' +
      '<div class="buy"><span class="price">' + money(p.price) + '<small>' + esc(p.unit) + '</small></span><span data-buy="' + p.id + '">' + buy(p) + '</span></div></article>';
  }
  function renderCats() {
    const first = id => cat.products.find(p => p.cat === id);
    $('#cats').innerHTML = '<button class="cat' + (filter === 'all' ? ' on' : '') + '" data-cat="all" role="tab">All groceries</button>' +
      cat.categories.filter(c => first(c.id)).map(c => '<button class="cat' + (filter === c.id ? ' on' : '') + '" data-cat="' + c.id + '" role="tab">' + thumb(first(c.id)) + esc(c.name) + '</button>').join('');
    $('#footCats').innerHTML = cat.categories.slice(0, 5).map(c => '<li><a href="#shop" data-cat="' + c.id + '">' + esc(c.name) + '</a></li>').join('');
  }
  function renderGrid(animate) {
    const q = query.trim().toLowerCase();
    const list = cat.products.filter(p => (filter === 'all' || p.cat === filter) && (!q || (p.name + ' ' + (p.bn || '') + ' ' + p.cat).toLowerCase().includes(q)));
    $('#grid').innerHTML = list.map(card).join('') || '<div class="empty"><p class="strong">Nothing on the shelf for “' + esc(query) + '”.</p><p>Try rice, dal, fish or tomato.</p></div>';
    $('#count').textContent = list.length + ' item' + (list.length === 1 ? '' : 's') + ' in stock today';
    if (animate && window.gsap && !reduce) gsap.fromTo('#grid .card', { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: .45, stagger: .025, ease: 'power2.out', overwrite: true });
  }
  function renderCartBits() {
    const s = sums();
    $('#cartCount').textContent = s.count; $('#cartSum').textContent = s.count ? money(s.subtotal) : 'Basket';
    $$('[data-buy]').forEach(el => { const p = product(el.dataset.buy); if (p) el.innerHTML = buy(p); });
    renderCart();
  }
  function change(id, d) {
    const p = product(id); if (!p) return;
    const n = Math.max(0, Math.min(p.stock, (cart[id] || 0) + d));
    if (d > 0 && n === (cart[id] || 0)) toast('Only ' + p.stock + ' in stock', 'err');
    if (n) cart[id] = n; else delete cart[id];
    saveCart(); renderCartBits();
    if (d > 0) { const b = $('#cartBtn'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
  }
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (a) { const id = a.dataset.id || a.closest('[data-id]').dataset.id; change(id, a.dataset.act === 'dec' ? -1 : 1); return; }
    const c = e.target.closest('[data-cat]');
    if (c) { filter = c.dataset.cat; renderCats(); renderGrid(true); return; }
    const rm = e.target.closest('[data-rm]'); if (rm) { delete cart[rm.dataset.rm]; saveCart(); renderCartBits(); return; }
    const close = e.target.closest('[data-close]'); if (close) closeAll();
  });
  $('#q').addEventListener('input', e => { query = e.target.value; renderGrid(); });
  $$('.lang button').forEach(b => b.addEventListener('click', () => { lang = b.dataset.lang; $$('.lang button').forEach(x => x.classList.toggle('on', x === b)); renderGrid(); renderCart(); }));

  /* ───── overlays ───── */
  const scrim = $('#scrim');
  function open(el) { closeAll(true); el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); scrim.classList.add('open'); }
  function closeAll(keep) { $$('.drawer.open, .modal.open').forEach(el => { el.classList.remove('open'); el.setAttribute('aria-hidden', 'true'); }); if (keep !== true) scrim.classList.remove('open'); }
  scrim.addEventListener('click', closeAll);
  $$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) closeAll(); }));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });
  $('#cartBtn').addEventListener('click', () => open($('#cart')));
  $('#ordersBtn').addEventListener('click', showOrders); $('#trackBtn').addEventListener('click', showOrders);

  /* ───── basket ───── */
  function renderCart() {
    const s = sums(), need = cat.settings.free_delivery_over - s.subtotal, pct = Math.min(100, Math.round(s.subtotal / cat.settings.free_delivery_over * 100));
    $('#cart').innerHTML = '<header><h2>Your basket <span class="muted small" style="font-family:var(--text)">' + s.count + ' item' + (s.count === 1 ? '' : 's') + '</span></h2><button class="iconbtn" data-close aria-label="Close">' + icon('x') + '</button></header>' +
      (s.count ? '<div class="body"><div class="freebar' + (need <= 0 ? ' done' : '') + '">' + (need > 0 ? 'Add <b>' + money(need) + '</b> more for free delivery' : '<b>Free delivery unlocked</b> for this order') + '<div class="track"><i style="width:' + pct + '%"></i></div></div>' +
        lines().map(l => '<div class="line">' + thumb(l.p) + '<div class="grow"><h4>' + esc(title(l.p)) + '</h4><div class="small muted">' + esc(l.p.unit) + ' · ' + money(l.p.price) + '</div><button class="rm" data-rm="' + l.p.id + '">Remove</button></div><div style="text-align:right">' + stepper(l.p, true) + '<div class="strong" style="margin-top:6px">' + money(l.p.price * l.qty) + '</div></div></div>').join('') + '</div>' +
        '<footer><div class="sum"><div><span>Subtotal</span><span>' + money(s.subtotal) + '</span></div><div><span>Delivery</span><span>' + (s.fee ? money(s.fee) : 'Free') + '</span></div><div class="tot"><span>Total</span><span>' + money(s.total) + '</span></div></div><button class="btn lg block" id="goCheckout" style="margin-top:14px">Checkout ' + icon('arrow', 18) + '</button></footer>'
        : '<div class="body"><div class="empty"><p class="strong" style="color:var(--ink);font-size:17px">Your basket is empty</p><p>Add a few things from the haat to get started.</p><button class="btn" data-close style="margin-top:16px">Browse groceries</button></div></div>');
    const go = $('#goCheckout'); if (go) go.addEventListener('click', showCheckout);
  }

  /* ───── checkout ───── */
  const SLOTS = ['Today, 3 – 5 pm', 'Today, 5 – 7 pm', 'Tomorrow, 9 – 11 am'];
  const PAYS = [['card', 'cd', 'Card', 'Visa, Mastercard · SSLCommerz', icon('card')], ['bkash', 'bk', 'bKash', 'Pay from your bKash wallet', 'bK'], ['nagad', 'ng', 'Nagad', 'Pay from your Nagad wallet', 'Ng'], ['cod', 'cs', 'Cash on delivery', 'Pay the rider at your door', icon('cash')]];
  function showCheckout() {
    const s = sums(), a = me.address;
    $('#checkoutSheet').innerHTML = '<form class="checkout" id="coForm" novalidate><div class="left">' +
      '<div class="row between"><h2>Checkout</h2><button type="button" class="iconbtn" data-close aria-label="Close">' + icon('x') + '</button></div>' +
      '<h3><b>1</b>Delivery address</h3><div class="two"><label class="field"><span>Full name</span><input class="input" name="name" value="' + esc(me.name) + '" required></label><label class="field"><span>Mobile number</span><input class="input" name="phone" value="' + esc(me.phone) + '" inputmode="tel" required pattern="01[0-9]{9}"></label></div>' +
      '<div class="two" style="margin-top:12px"><label class="field"><span>House and road</span><input class="input" name="line" value="' + esc(a.line) + '" required></label><label class="field"><span>Area</span><select class="input" name="area"><option>Sadar North</option><option>Sadar South</option><option>Bazar Area</option></select></label></div>' +
      '<label class="field" style="margin-top:12px"><span>Note for the rider (optional)</span><input class="input" name="note" value="' + esc(a.note || '') + '"></label>' +
      '<h3><b>2</b>Delivery slot</h3><div class="opts slots">' + SLOTS.map((t, i) => '<label class="opt"><input type="radio" name="slot" value="' + t + '"' + (i === 1 ? ' checked' : '') + '><span><b>' + t.split(', ')[1] + '</b><small>' + t.split(', ')[0] + '</small></span></label>').join('') + '</div>' +
      '<h3><b>3</b>Payment</h3><div class="opts">' + PAYS.map((p, i) => '<label class="opt"><input type="radio" name="method" value="' + p[0] + '"' + (i === 1 ? ' checked' : '') + '><span class="mark ' + p[1] + '">' + p[4] + '</span><span><b>' + p[2] + '</b><small>' + p[3] + '</small></span><span class="tick">' + icon('check', 14) + '</span></label>').join('') + '</div>' +
      '<div class="secure">' + icon('shield', 16) + 'Card and wallet payments are confirmed by the gateway before the store sees the order.</div></div>' +
      '<div class="right"><h3 style="margin-top:6px">Order summary</h3>' + lines().map(l => '<div class="line" style="border-color:#e6d9c6">' + thumb(l.p) + '<div class="grow"><h4>' + esc(l.p.name) + '</h4><div class="small muted">' + l.qty + ' × ' + esc(l.p.unit) + '</div></div><span class="strong">' + money(l.p.price * l.qty) + '</span></div>').join('') +
      '<div class="sum" style="margin-top:16px"><div><span>Subtotal</span><span>' + money(s.subtotal) + '</span></div><div><span>Delivery</span><span>' + (s.fee ? money(s.fee) : 'Free') + '</span></div><div class="tot"><span>Total</span><span>' + money(s.total) + '</span></div></div>' +
      '<button class="btn lg block" style="margin-top:18px" id="place">Place order · ' + money(s.total) + '</button><p class="small muted" style="margin-top:10px;text-align:center">You will get a 4-digit delivery code to show the rider.</p></div></form>';
    $('#coForm').elements.area.value = a.area;
    $('#coForm').addEventListener('submit', placeOrder);
    open($('#checkout'));
  }
  async function placeOrder(e) {
    e.preventDefault();
    const f = e.target, bad = ['name', 'phone', 'line'].filter(k => { const ok = f.elements[k].checkValidity(); f.elements[k].classList.toggle('bad', !ok); return !ok; });
    if (bad.length) { toast(bad[0] === 'phone' ? 'Enter an 11-digit mobile number starting with 01' : 'Please complete the delivery address', 'err'); f.elements[bad[0]].focus(); return; }
    $('#place').disabled = true;
    try {
      const { order } = await Api.placeOrder({ items: lines().map(l => ({ product_id: l.p.id, qty: l.qty })), address: { line: f.elements.line.value, area: f.elements.area.value, note: f.elements.note.value }, slot: f.elements.slot.value, method: f.elements.method.value });
      cart = {}; saveCart(); await refresh();
      if (order.payment.method === 'cod') return showOrders(order.code);
      const pay = await Api.payInit({ code: order.code });
      showGateway(order, pay);
    } catch (err) { toast(err.message, 'err'); $('#place').disabled = false; }
  }
  function showGateway(order, pay) {
    const m = order.payment.method, look = { card: ['cd', icon('card', 28), 'SSLCommerz secure card payment'], bkash: ['bk', 'bKash', 'bKash wallet payment'], nagad: ['ng', 'Nagad', 'Nagad wallet payment'] }[m];
    $('#gatewaySheet').innerHTML = '<div class="gateway"><span class="sandbox">Sandbox gateway</span><div class="logo mark ' + look[0] + '" style="margin-top:14px">' + look[1] + '</div><h2>' + look[2] + '</h2><p class="muted small">Notun Haat · order ' + order.code + '</p><div class="amt">' + money(order.total) + '</div>' +
      '<form id="payForm">' + (m === 'card' ? '<label class="field"><span>Card number</span><input class="input" value="4111 1111 1111 1111" inputmode="numeric" required></label><div class="two"><label class="field"><span>Expiry</span><input class="input" value="12 / 28" required></label><label class="field"><span>CVC</span><input class="input" value="123" required></label></div>'
        : '<label class="field"><span>' + look[1] + ' account number</span><input class="input" value="' + esc(me.phone) + '" inputmode="tel" required></label><label class="field"><span>PIN</span><input class="input" type="password" value="12345" required></label>') +
      '<button class="btn lg block" style="margin-top:6px">Confirm payment</button><button type="button" class="btn ghost block" id="payFail">Cancel payment</button></form>' +
      '<p class="small muted" style="margin-top:12px">Test mode: no money moves. With merchant credentials this step is the real ' + (m === 'card' ? 'SSLCommerz' : look[1]) + ' page.</p></div>';
    open($('#gateway'));
    const done = async status => { try { const r = await Api.payConfirm({ session: pay.session, status }); toast(status === 'VALID' ? 'Payment received, ' + money(r.order.total) : 'Payment cancelled. You can pay again from My orders.', status === 'VALID' ? '' : 'err'); await refresh(); showOrders(order.code); } catch (err) { toast(err.message, 'err'); } };
    $('#payForm').addEventListener('submit', e => { e.preventDefault(); done('VALID'); });
    $('#payFail').addEventListener('click', () => done('FAILED'));
  }

  /* ───── my orders and live tracking ───── */
  const STEPS = [['placed', 'Order placed'], ['assigned', 'Rider assigned'], ['picked_up', 'Picked up from the store'], ['on_the_way', 'On the way'], ['delivered', 'Delivered']];
  let fresh = null;
  function orderCard(o, big) {
    const at = s => { const t = o.timeline.find(x => x.status === s); return t ? clock(t.at) : ''; }, pos = Api.FLOW.indexOf(o.status), live = !['delivered', 'cancelled'].includes(o.status);
    const steps = STEPS.map(([s, label]) => { const i = Api.FLOW.indexOf(s), state = o.status === 'cancelled' ? '' : pos > i || o.status === 'delivered' ? 'done' : (pos === i || (s === 'assigned' && o.status === 'accepted')) ? 'now' : ''; return '<li class="' + state + '"><span class="dot">' + icon('check', 13) + '</span><span>' + label + '</span><span class="small muted">' + (state ? at(s) : '') + '</span></li>'; }).join('');
    return '<article class="ordercard"><div class="row between"><span class="code">' + o.code + '</span>' + statusBadge(o.status) + '</div><div class="small muted" style="margin-top:2px">' + esc(o.slot) + ' · ' + (n => n + ' item' + (n === 1 ? '' : 's'))(o.items.reduce((n, i) => n + i.qty, 0)) + ' · ' + money(o.total) + '</div>' +
      (big || live ? (live ? '<div class="otp"><span>Delivery code<br><span style="opacity:.7">Tell it to the rider at the door</span></span><b>' + o.otp + '</b></div>' : '<div style="height:12px"></div>') + '<ul class="track">' + steps + '</ul>' +
        (o.rider ? '<div class="ridercard"><span class="av">' + icon('bike') + '</span><div class="grow"><div class="strong">' + esc(o.rider.name) + '</div><div class="small muted">' + esc(o.rider.vehicle) + ' · your rider</div></div><a class="btn sm dark" href="tel:' + esc(o.rider.phone) + '">' + icon('phone', 15) + 'Call</a></div>' : '') : '') +
      '<div class="row between" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line-2)">' + methodChip(o.payment.method) + payBadge(o.payment) + '</div></article>';
  }
  async function showOrders(code) {
    if (typeof code === 'string') fresh = code;
    const { orders } = await Api.myOrders();
    const f = orders.find(o => o.code === fresh);
    $('#orders').innerHTML = '<header><h2>My orders</h2><button class="iconbtn" data-close aria-label="Close">' + icon('x') + '</button></header><div class="body">' +
      (f ? '<div class="done-hero"><div class="ok">' + icon('check', 30) + '</div><h2>Thank you, ' + esc(me.name.split(' ')[0]) + '!</h2><p class="muted" style="margin-top:6px">Order ' + f.code + ' is with the store. We will assign a rider shortly.</p></div>' : '') +
      (orders.length ? orders.map(o => orderCard(o, o.code === fresh)).join('') : '<div class="empty">No orders yet.</div>') + '</div>';
    if (!$('#orders').classList.contains('open')) open($('#orders'));
  }

  /* ───── data and live updates ───── */
  async function refresh() { cat = await Api.catalog(); renderCats(); renderGrid(); renderCartBits(); }
  Api.onChange(async () => { await refresh(); if ($('#orders').classList.contains('open')) showOrders(); });

  /* ───── motion ───── */
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const top = $('#top'); addEventListener('scroll', () => top.classList.toggle('stuck', scrollY > 40), { passive: true });
  await refresh();
  if (window.gsap && !reduce) {
    gsap.registerPlugin(ScrollTrigger);
    gsap.ticker.lagSmoothing(0);                    // a busy device finishes the reveals on time instead of stretching them
    gsap.from('[data-hero]', { opacity: 0, y: 28, duration: .9, stagger: .09, ease: 'power3.out', delay: .1 });
    gsap.from('.hero .media', { scale: 1.08, duration: 1.8, ease: 'power2.out' });
    gsap.to('.hero .media', { yPercent: 9, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });
    $$('.reveal').forEach(el => gsap.to(el, { opacity: 1, y: 0, duration: .8, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%' } }));
    ScrollTrigger.batch('#grid .card', { start: 'top 94%', once: true, onEnter: els => gsap.from(els, { opacity: 0, y: 26, duration: .6, stagger: .05, ease: 'power2.out', overwrite: true }) });
    $$('.panel > img').forEach(img => gsap.fromTo(img, { yPercent: -6, scale: 1.12 }, { yPercent: 6, scale: 1.12, ease: 'none', scrollTrigger: { trigger: img.parentNode, start: 'top bottom', end: 'bottom top', scrub: true } }));
  } else document.documentElement.classList.add('no-motion');
  window.Store = { showOrders, showCheckout, open, closeAll };
})();
