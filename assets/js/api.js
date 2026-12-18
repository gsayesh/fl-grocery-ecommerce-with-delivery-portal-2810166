/* Notun Haat — data layer shared by the store, the admin panel and the rider portal.
 *
 * Two modes, one interface (see docs/API.md):
 *   remote  the PHP REST API in /api (used automatically when it answers /health)
 *   local   the same rules running in the browser on localStorage, so the demo works on any static host
 * Every method returns a Promise, so the screens never know which mode they are in.
 */
(function () {
  'use strict';
  const KEY = 'nh_db_v3', DAY = 864e5, MIN = 6e4;
  const FLOW = ['placed', 'assigned', 'accepted', 'picked_up', 'on_the_way', 'delivered'];
  const DEMO = { customer: ['01711000002', '1234'], admin: ['01700000001', '1234'], rider: ['01722000011', '1234'] };
  const listeners = [];
  let mode = 'local', db = null;
  const tokens = {};

  /* ───────────── helpers ───────────── */
  const iso = t => new Date(t).toISOString();
  const rnd = (n, chars) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  const clone = o => JSON.parse(JSON.stringify(o));
  const fail = (status, error) => { const e = new Error(error); e.status = status; throw e; };
  const dayIndex = at => Math.floor((Date.now() - new Date(at).getTime()) / DAY);   // 0 = the last 24 hours

  /* ───────────── local database ───────────── */
  function totals(items, s) {
    const subtotal = items.reduce((a, i) => a + i.price * i.qty, 0);
    const delivery_fee = subtotal >= s.free_delivery_over ? 0 : s.delivery_fee;
    return { subtotal, delivery_fee, total: subtotal + delivery_fee };
  }
  function seedDb() {
    const S = clone(window.NH_SEED), now = Date.now();
    const d = { settings: S.settings, categories: S.categories, products: S.products, users: S.users, orders: [], settlements: [], payouts: [] };
    const user = id => d.users.find(u => u.id === id);
    S.orders.forEach((o, n) => {
      const c = user(o.customer_id), created = now - o.mins_ago * MIN, online = o.method !== 'cod';
      const upTo = o.status === 'cancelled' ? 0 : FLOW.indexOf(o.status);
      const gaps = [0, 4, 3, 9, 6, 17];                       // minutes between the steps of a seeded order
      let t = created;
      const timeline = FLOW.slice(0, upTo + 1).map((status, i) => ({ status, at: iso(t = Math.min(now - (upTo - i) * MIN, t + gaps[i] * MIN)) }));
      if (o.status === 'cancelled') timeline.push({ status: 'cancelled', at: iso(created + 12 * MIN) });
      const delivered = o.status === 'delivered';
      d.orders.push(Object.assign({
        code: o.code, status: o.status, created_at: iso(created), customer: { id: c.id, name: c.name, phone: c.phone },
        address: o.address || c.address, slot: o.slot, items: o.items, rider_id: o.rider_id || null,
        payment: { method: o.method, status: o.status === 'cancelled' ? (online ? 'refunded' : 'cancelled') : online ? 'paid' : delivered ? 'cod_collected' : 'cod_due', txn: online ? rnd(10, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') : null },
        otp: String(1000 + ((n * 7919 + 4821) % 9000)), tip: o.tip || 0, rider_fee: S.settings.rider_fee, timeline,
      }, totals(o.items, S.settings)));
    });
    // COD cash from older days was already handed in; only the last 24 hours are still in the riders' hands
    d.orders.filter(o => o.payment.status === 'cod_collected' && dayIndex(o.created_at) > 0)
      .forEach(o => d.settlements.push({ rider_id: o.rider_id, amount: o.total, at: o.created_at }));
    S.payouts.forEach(p => d.payouts.push({ rider_id: p.rider_id, amount: p.amount, ref: p.ref, at: iso(now - p.days_ago * DAY) }));
    return d;
  }
  function load() {
    try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { db = null; }
    if (!db || !db.orders) { db = seedDb(); save(true); }
  }
  function save(silent) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* private mode: keep it in memory */ }
    if (!silent) listeners.forEach(fn => fn());
  }
  window.addEventListener('storage', e => { if (e.key === KEY && mode === 'local') { load(); listeners.forEach(fn => fn()); } });

  const L = {
    riderOf(o) { const r = db.users.find(u => u.id === o.rider_id); return r ? { id: r.id, name: r.name, phone: r.phone, vehicle: r.vehicle } : null; },
    out(o, forRider) { const x = clone(o); x.rider = L.riderOf(o); if (forRider) delete x.otp; return x; },
    find(code) { return db.orders.find(o => o.code === code) || fail(404, 'Order not found'); },
    step(o, status) { o.status = status; o.timeline.push({ status, at: iso(Date.now()) }); },
    cash(riderId) {
      const got = db.orders.filter(o => o.rider_id === riderId && o.payment.status === 'cod_collected').reduce((a, o) => a + o.total, 0);
      return got - db.settlements.filter(s => s.rider_id === riderId).reduce((a, s) => a + s.amount, 0);
    },
    rider(u) {
      const mine = db.orders.filter(o => o.rider_id === u.id), active = mine.filter(o => !['delivered', 'cancelled'].includes(o.status));
      const done = mine.filter(o => o.status === 'delivered');
      return { id: u.id, name: u.name, phone: u.phone, vehicle: u.vehicle, zone: u.zone, active: active.length,
        availability: u.availability === 'offline' ? 'offline' : active.length ? 'on_delivery' : 'available',
        delivered_today: done.filter(o => dayIndex(o.created_at) === 0).length, cash_in_hand: L.cash(u.id),
        earned_week: done.filter(o => dayIndex(o.created_at) < 7).reduce((a, o) => a + o.rider_fee + o.tip, 0),
        payouts: db.payouts.filter(p => p.rider_id === u.id) };
    },
    week(orders, value) {   // seven buckets, oldest first; the last one is "today"
      return Array.from({ length: 7 }, (_, k) => {
        const i = 6 - k, list = orders.filter(o => dayIndex(o.created_at) === i);
        return { date: iso(Date.now() - i * DAY).slice(0, 10), orders: list.length, deliveries: list.length, revenue: list.reduce((a, o) => a + value(o), 0), total: list.reduce((a, o) => a + value(o), 0) };
      });
    },
  };

  const local = {
    catalog: () => ({ settings: db.settings, categories: db.categories, products: db.products.filter(p => p.active) }),
    placeOrder(b, me) {
      if (!b.items || !b.items.length) fail(400, 'Your basket is empty');
      if (!b.address || !b.address.line) fail(400, 'Please add a delivery address');
      if (!['card', 'bkash', 'nagad', 'cod'].includes(b.method)) fail(400, 'Choose a payment method');
      const items = b.items.map(i => {
        const p = db.products.find(x => x.id === i.product_id && x.active) || fail(404, 'Product not found');
        if (p.stock < i.qty) fail(409, p.name + ': only ' + p.stock + ' left');
        return { product_id: p.id, name: p.name, unit: p.unit, price: p.price, qty: i.qty, img: p.img };
      });
      items.forEach(i => { db.products.find(p => p.id === i.product_id).stock -= i.qty; });
      const now = iso(Date.now()), o = Object.assign({
        code: db.settings.order_prefix + db.settings.next_order_no++, status: 'placed', created_at: now,
        customer: { id: me.id, name: me.name, phone: me.phone }, address: b.address, slot: b.slot, items, rider_id: null,
        payment: { method: b.method, status: b.method === 'cod' ? 'cod_due' : 'pending', txn: null },
        otp: rnd(4, '123456789'), tip: Math.max(0, parseInt(b.tip, 10) || 0), rider_fee: db.settings.rider_fee, timeline: [{ status: 'placed', at: now }],
      }, totals(items, db.settings));
      db.orders.unshift(o); save();
      return { order: L.out(o) };
    },
    myOrders: (b, me) => ({ orders: db.orders.filter(o => o.customer.id === me.id).map(o => L.out(o)) }),
    order: b => ({ order: L.out(L.find(b.code)) }),
    payInit(b) {
      const o = L.find(b.code);
      if (o.payment.method === 'cod') fail(400, 'Cash on delivery needs no online payment');
      o.payment.session = 'SBX-' + rnd(12, 'abcdef0123456789'); save(true);
      return { gateway: o.payment.method === 'card' ? 'sslcommerz' : o.payment.method, session: o.payment.session, redirect_url: '#sandbox-gateway' };
    },
    payConfirm(b) {
      const o = db.orders.find(x => x.payment.session === b.session) || fail(404, 'Unknown payment session');
      if (b.status === 'VALID') { o.payment.status = 'paid'; o.payment.txn = rnd(10, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'); }
      save(); return { order: L.out(o) };
    },
    summary() {
      const live = db.orders.filter(o => o.status !== 'cancelled'), today = live.filter(o => dayIndex(o.created_at) === 0);
      const by_method = { cod: 0, bkash: 0, nagad: 0, card: 0 };
      live.filter(o => dayIndex(o.created_at) < 7).forEach(o => { by_method[o.payment.method] += 1; });
      return { today: { orders: today.length, revenue: today.reduce((a, o) => a + o.total, 0), delivered: today.filter(o => o.status === 'delivered').length, to_assign: live.filter(o => o.status === 'placed').length },
        cod_unsettled: db.users.filter(u => u.role === 'rider').reduce((a, u) => a + L.cash(u.id), 0),
        low_stock: db.products.filter(p => p.active && p.stock <= 6), sales_7d: L.week(live, o => o.total), by_method };
    },
    adminOrders: () => ({ orders: db.orders.map(o => L.out(o)) }),
    assign(b) {
      const o = L.find(b.code), r = db.users.find(u => u.id === b.rider_id && u.role === 'rider') || fail(404, 'Rider not found');
      if (!['placed', 'assigned'].includes(o.status)) fail(409, 'This order is already with its rider');
      o.rider_id = r.id; if (o.status === 'placed') L.step(o, 'assigned'); else o.timeline[o.timeline.length - 1].at = iso(Date.now());
      save(); return { order: L.out(o) };
    },
    cancel(b) {
      const o = L.find(b.code);
      if (FLOW.indexOf(o.status) >= 3 || o.status === 'cancelled') fail(409, 'This order can no longer be cancelled');
      o.items.forEach(i => { const p = db.products.find(x => x.id === i.product_id); if (p) p.stock += i.qty; });
      L.step(o, 'cancelled'); o.payment.status = o.payment.status === 'paid' ? 'refunded' : 'cancelled';
      save(); return { order: L.out(o) };
    },
    products: () => ({ products: db.products }),
    saveProduct(b) {
      if (!b.name || !(b.price > 0)) fail(400, 'A product needs a name and a price');
      let p = db.products.find(x => x.id === b.id);
      if (!p) { p = { id: Math.max(0, ...db.products.map(x => x.id)) + 1, sku: 'NH-' + (101 + db.products.length), slug: b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), fit: 'cover', active: 1 }; db.products.push(p); }
      ['name', 'bn', 'cat', 'unit', 'tag', 'img', 'fit'].forEach(k => { if (b[k] !== undefined) p[k] = b[k]; });
      ['price', 'stock'].forEach(k => { if (b[k] !== undefined) p[k] = Math.max(0, parseInt(b[k], 10) || 0); });
      if (b.active !== undefined) p.active = b.active ? 1 : 0;
      save(); return { product: p };
    },
    deleteProduct(b) { db.products = db.products.filter(p => p.id !== b.id); save(); return { ok: true }; },
    riders: () => ({ riders: db.users.filter(u => u.role === 'rider').map(L.rider) }),
    settle(b) {
      const u = db.users.find(x => x.id === b.rider_id && x.role === 'rider') || fail(404, 'Rider not found');
      const amount = Math.min(parseInt(b.amount, 10) || 0, L.cash(u.id));
      if (amount <= 0) fail(400, 'Nothing to settle');
      db.settlements.push({ rider_id: u.id, amount, at: iso(Date.now()) }); save();
      return { rider: L.rider(u) };
    },
    deliveries(b, me) {
      const mine = db.orders.filter(o => o.rider_id === me.id);
      return { active: mine.filter(o => !['delivered', 'cancelled'].includes(o.status)).map(o => L.out(o, true)), done: mine.filter(o => o.status === 'delivered').map(o => L.out(o, true)) };
    },
    setStatus(b, me) {
      const o = L.find(b.code);
      if (o.rider_id !== me.id) fail(403, 'This delivery is not assigned to you');
      if (FLOW.indexOf(b.status) !== FLOW.indexOf(o.status) + 1) fail(409, 'Steps must be done in order');
      if (b.status === 'delivered') {
        if (String(b.otp) !== o.otp) fail(400, 'That code does not match. Ask the customer for the 4-digit code.');
        if (o.payment.method === 'cod') { if (parseInt(b.cod_collected, 10) !== o.total) fail(400, 'Collect exactly the order total'); o.payment.status = 'cod_collected'; }
      }
      L.step(o, b.status); save(); return { order: L.out(o, true) };
    },
    availability(b, me) { db.users.find(u => u.id === me.id).availability = b.availability; save(); return { rider: L.rider(db.users.find(u => u.id === me.id)) }; },
    earnings(b, me) {
      const done = db.orders.filter(o => o.rider_id === me.id && o.status === 'delivered'), today = done.filter(o => dayIndex(o.created_at) === 0);
      const fees = today.reduce((a, o) => a + o.rider_fee, 0), tips = today.reduce((a, o) => a + o.tip, 0), week = L.week(done, o => o.rider_fee + o.tip);
      return { today: { deliveries: today.length, fees, tips, total: fees + tips }, week, week_total: week.reduce((a, d) => a + d.total, 0), cash_in_hand: L.cash(me.id), payouts: db.payouts.filter(p => p.rider_id === me.id) };
    },
  };

  /* ───────────── remote (PHP) ───────────── */
  const BASE = 'api/index.php';
  const routes = {   // method name → [HTTP verb, path, role]
    catalog: ['GET', () => '/catalog'], placeOrder: ['POST', () => '/orders', 'customer'], myOrders: ['GET', () => '/orders', 'customer'],
    order: ['GET', b => '/orders/' + b.code, 'customer'], payInit: ['POST', b => '/payments/' + b.code + '/init', 'customer'], payConfirm: ['POST', () => '/payments/ipn', 'customer'],
    summary: ['GET', () => '/admin/summary', 'admin'], adminOrders: ['GET', () => '/admin/orders', 'admin'], assign: ['POST', b => '/admin/orders/' + b.code + '/assign', 'admin'],
    cancel: ['POST', b => '/admin/orders/' + b.code + '/cancel', 'admin'], products: ['GET', () => '/admin/products', 'admin'],
    saveProduct: [b => (b.id ? 'PUT' : 'POST'), b => '/admin/products' + (b.id ? '/' + b.id : ''), 'admin'], deleteProduct: ['DELETE', b => '/admin/products/' + b.id, 'admin'],
    riders: ['GET', () => '/admin/riders', 'admin'], settle: ['POST', b => '/admin/riders/' + b.rider_id + '/settle', 'admin'],
    deliveries: ['GET', () => '/rider/deliveries', 'rider'], setStatus: ['POST', b => '/rider/deliveries/' + b.code + '/status', 'rider'],
    availability: ['POST', () => '/rider/availability', 'rider'], earnings: ['GET', () => '/rider/earnings', 'rider'],
  };
  async function http(verb, path, body, token) {
    const res = await fetch(BASE + path, { method: verb, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: verb === 'GET' ? undefined : JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) fail(res.status, data.error || 'Request failed');
    return data;
  }
  async function token(role) {
    const k = role === 'rider' ? 'rider' + riderId : role;
    if (!tokens[k]) {
      const cred = role === 'rider' ? [riderPhone(), '1234'] : DEMO[role];
      tokens[k] = (await http('POST', '/auth/login', { phone: cred[0], pin: cred[1] })).token;
    }
    return tokens[k];
  }

  /* ───────────── who is signed in (demo accounts) ───────────── */
  let riderId = parseInt(sessionStorage.getItem('nh_rider') || '11', 10);
  const riderPhone = () => (window.NH_SEED.users.find(u => u.id === riderId) || {}).phone;
  function me(role) {
    const users = (db || window.NH_SEED).users;
    return role === 'rider' ? users.find(u => u.id === riderId) : users.find(u => u.role === role);
  }

  async function call(name, body) {
    body = body || {};
    const role = routes[name][2];
    if (mode === 'remote') {
      const r = routes[name], verb = typeof r[0] === 'function' ? r[0](body) : r[0];
      const out = await http(verb, r[1](body), body, role ? await token(role) : null);
      if (verb !== 'GET') listeners.forEach(fn => fn());
      return out;
    }
    await new Promise(r => setTimeout(r, 60));          // a network-like beat so loading states are real
    return clone(local[name](body, role ? me(role) : null));
  }

  const Api = { FLOW, me, get mode() { return mode; } };
  Object.keys(routes).forEach(name => { Api[name] = body => call(name, body); });
  Api.onChange = fn => listeners.push(fn);
  Api.asRider = id => { riderId = id; sessionStorage.setItem('nh_rider', id); listeners.forEach(fn => fn()); };
  Api.riderId = () => riderId;
  Api.reset = () => { localStorage.removeItem(KEY); load(); listeners.forEach(fn => fn()); };
  Api.ready = (async () => {
    load();
    if (/^https?:$/.test(location.protocol) && !/github\.io$/.test(location.hostname)) {
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 1500);
        const res = await fetch(BASE + '/health', { signal: ctl.signal }); clearTimeout(t);
        if (res.ok && (await res.json()).ok) { mode = 'remote'; setInterval(() => listeners.forEach(fn => fn()), 5000); }
      } catch (e) { /* no PHP here: stay local */ }
    }
    return mode;
  })();
  window.Api = Api;
})();
